import fs from "fs";
import dotenv from "dotenv";
dotenv.config();

const base = (process.env.OSP_BASE_URL || "http://103.84.132.26").replace(/\/$/, "");
const jar = new Map();

function storeCookies(response) {
  const list = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  for (const cookie of list) {
    const pair = cookie.split(";")[0];
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

function cookieHeader() {
  return [...jar.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
}

async function request(url, options = {}, hops = 0) {
  const response = await fetch(url, {
    ...options,
    redirect: "manual",
    headers: { ...(options.headers || {}), cookie: cookieHeader() }
  });
  storeCookies(response);
  if ([301, 302, 303, 307, 308].includes(response.status) && hops < 5) {
    return request(new URL(response.headers.get("location"), url).href, { method: "GET" }, hops + 1);
  }
  return response;
}

await request(`${base}/ospauth/OAuth/Authorize?scope=afo&client_id=${process.env.OSP_CLIENT_ID}&redirect_uri=none&response_type=code`);
const auth = await request(`${base}/OSPAuth/OAuth/Authenticate`, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    login: process.env.OSP_USER || process.env.SEED_USER || "",
    password: process.env.OSP_PASSWORD || process.env.SEED_PASSWORD || ""
  })
});
const html = await auth.text();
const match = html.match(/CODE='([^']+)'/);
if (!match || match[1] === "notauthorized") throw new Error("login failed");
const tokenResponse = await fetch(`${base}/ospauth/Ws/Token`, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader() },
  body: new URLSearchParams({
    grant_type: "authorization_code",
    code: match[1],
    client_id: process.env.OSP_CLIENT_ID,
    client_secret: process.env.OSP_CLIENT_SECRET,
    redirect_uri: "none"
  })
});
const tokenJson = await tokenResponse.json();
const accessToken = tokenJson.data.access_token;
console.log("login ok");

async function api(pathname, body) {
  const response = await fetch(base + pathname, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      cookie: cookieHeader()
    },
    body: JSON.stringify(body)
  });
  const json = await response.json();
  const data = json.data;
  const rows = Array.isArray(data) ? data : null;
  console.log(pathname, JSON.stringify(body).slice(0, 180), response.status, json.successful, rows ? `rows ${rows.length}` : typeof data, json.msg || json.data && !rows ? String(json.data).slice(0, 80) : "");
  return { status: response.status, json, rows };
}

const types = await api("/web9/materialscontroller/materials", { httpVerb: "get", networkId: 1, materialType: "devicetype" });
const devices = types.rows || [];
const out = { devices, ports: {}, strands: {}, links: {}, errors: [] };

for (const device of devices) {
  const related = { xType: device.xType, xId: device.xId, xName: device.xName };
  const id = device.xId;
  const variants = [
    related,
    { xType: "devicetype", xId: id },
    { xType: "devicetype", xId: id, tablename: "devicetype" },
    device
  ];
  out.ports[id] = {};
  out.strands[id] = {};
  out.links[id] = {};
  for (const entity of variants) {
    const key = Object.keys(entity).join("+");
    out.ports[id][key] = await api("/web9/portscontroller/ports", { httpVerb: "get", networkId: 1, relatedEntity: entity });
    out.strands[id][key] = await api("/web9/strandscontroller/strands", { httpVerb: "get", networkId: 1, relatedEntity: entity });
    out.links[id][key] = await api("/web9/linkscontroller/links?related=true", { httpVerb: "get", networkId: 1, networkEntity: entity });
    out.links[id][key + "-rel"] = await api("/web9/linkscontroller/links?related=true", { httpVerb: "get", networkId: 1, relatedEntity: entity });
  }
}

fs.writeFileSync("data/osp-splitter-ports2.json", JSON.stringify(out, null, 2));
console.log("wrote data/osp-splitter-ports2.json");
