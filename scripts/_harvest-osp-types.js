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

async function api(pathname, body) {
  const response = await fetch(base + pathname, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const json = await response.json();
  return json;
}

const types = [
  ["Access Point Type", "apt"],
  ["Aerial Strand Type", "plnt"],
  ["Building Type", "bdgt"],
  ["Duct Bank Type", "dbt"],
  ["Equipment Type", "eqpt"],
  ["PON Splitter Type", "devicetype"],
  ["Patch Type", "patcht"],
  ["Plan Line Type", "planlinetype"],
  ["Plan Point Type", "planpointtype"],
  ["Pole Type", "poletype"],
  ["Rack Type", "rackt"],
  ["Span Type", "spant"],
  ["Splice Point Type", "spt"],
  ["Term Point Type", "tpt"]
];

const out = {};
for (const [label, materialType] of types) {
  const json = await api("/web9/materialscontroller/materials", {
    httpVerb: "get",
    networkId: 1,
    materialType
  });
  const rows = Array.isArray(json.data) ? json.data : [];
  const keys = {};
  for (const row of rows) {
    for (const [key, value] of Object.entries(row || {})) {
      if (!(key in keys)) keys[key] = value;
    }
  }
  out[materialType] = {
    label,
    ok: json.successful,
    error: json.successful ? null : String(json.data || json.msg || "").slice(0, 200),
    count: rows.length,
    keys: Object.keys(keys),
    sample: rows[0] || null,
    sample2: rows[1] || null,
    all: rows
  };
  console.log(label, materialType, json.successful ? rows.length : json.data || json.msg, Object.keys(keys).join(","));
}

fs.writeFileSync("data/osp-types.json", JSON.stringify(out, null, 2));
console.log("wrote data/osp-types.json");
