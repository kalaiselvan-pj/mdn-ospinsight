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
  if (!json.successful) throw new Error(`${pathname} ${String(json.data || json.msg || "fail").slice(0, 180)}`);
  return json.data;
}

const defaults = {};
for (const key of [
  "City", "State", "Zip", "Install Company", "Stage", "Designation", "Priority", "Floors",
  "Owner", "Cable Size", "Units", "Medium Units", "Initiator", "Term. Point Designation",
  "Saved Route Designation", "Manufacturer", "manufacturer", "MEDIANET WIFI", "Placement",
  "Designated", "Plate Marking", "Pole Designation", "Pole Type", "Aerial Strand Type",
  "Category", "Connector Type", "Directions", "Side", "Status", "Strand Status", "Route Status",
  "planpxDesignation", "planlxDesignation", "planpxType", "planlxType"
]) {
  try {
    defaults[key] = await api("/web9/Ws/defaults", { networkId: 1, s1: key });
    const rows = Array.isArray(defaults[key]) ? defaults[key] : [];
    console.log("default", key, rows.length, JSON.stringify(rows[0] || {}).slice(0, 120));
  } catch (error) {
    defaults[key] = { error: error.message };
    console.log("default", key, error.message);
  }
}

const materials = {};
for (const materialType of ["spt", "tpt", "bdgt", "apt", "spant", "devicetype", "splitter", "sla", "poletype", "dbt", "rackt", "eqpt", "roomt", "floort"]) {
  try {
    materials[materialType] = await api("/web9/materialscontroller/materials", {
      httpVerb: "get",
      networkId: 1,
      materialType
    });
    const rows = Array.isArray(materials[materialType]) ? materials[materialType] : [];
    console.log("material", materialType, rows.length, JSON.stringify(rows[0] || {}).slice(0, 160));
  } catch (error) {
    materials[materialType] = { error: error.message };
    console.log("material", materialType, error.message);
  }
}

let workorders = [];
try {
  workorders = await api("/web9/WorkOrderController/workorders", { httpVerb: "get", networkId: 1 });
  const rows = Array.isArray(workorders) ? workorders : [];
  console.log("workorders", rows.length, JSON.stringify(rows[0] || {}).slice(0, 160));
} catch (error) {
  workorders = { error: error.message };
  console.log("workorders", error.message);
}

fs.writeFileSync("data/lookups.json", JSON.stringify({ defaults, materials, workorders }));
console.log("wrote data/lookups.json");
