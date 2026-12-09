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
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  return response.json();
}

const types = [
  "apt", "plnt", "bdgt", "dbt", "eqpt", "devicetype", "patcht",
  "planlinetype", "planpointtype", "poletype", "rackt", "spant", "spt", "tpt",
  "equipmenttype", "pole_linetype", "ductbanktype"
];

const dicts = {};
for (const xType of types) {
  const json = await api(`/web9/Ws/getOSPDictionary/1/${xType}`);
  const data = json.successful ? json.data : json;
  const fields = Array.isArray(data) ? data : (data?.fields || data?.dictionary || []);
  dicts[xType] = { ok: json.successful !== false, rawType: Array.isArray(data) ? "array" : typeof data, fields };
  if (Array.isArray(fields) && fields.length) {
    console.log(xType, fields.length, fields.map((row) => `${row.fieldname || row.name}:${row.caption || ""}:${row.visible}:${row.required}:${row.fieldtype || row.type || ""}`).join(" | "));
  } else {
    console.log(xType, "empty", JSON.stringify(data).slice(0, 180));
  }
}

const defaults = {};
for (const key of [
  "Access Type", "Types", "typ", "Pole Type", "Aerial Strand Type", "Building Type",
  "planpxType", "planlxType", "planpxDesignation", "planlxDesignation",
  "Manufacturer", "Medium", "Units", "Dielectric", "Color Code", "Class", "Anchor",
  "Power Draw Units", "Splitter", "Type Designation", "Height Units", "Dimension Units",
  "Hole Spacing", "Span Type", "Access Point Type"
]) {
  const json = await api("/web9/Ws/defaults", { networkId: 1, s1: key });
  const rows = json.successful && Array.isArray(json.data) ? json.data : [];
  defaults[key] = rows.map((row) => row.s2);
  console.log("default", key, defaults[key].join("|"));
}

fs.writeFileSync("data/osp-type-dicts.json", JSON.stringify({ dicts, defaults }, null, 2));
console.log("wrote data/osp-type-dicts.json");
