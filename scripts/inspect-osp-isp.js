import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: path.join(root, ".env") });
const dataDir = path.join(root, "data");
fs.mkdirSync(dataDir, { recursive: true });

const base = (process.env.OSP_BASE_URL || "http://103.84.132.26").replace(/\/$/, "");
const clientId = process.env.OSP_CLIENT_ID;
const clientSecret = process.env.OSP_CLIENT_SECRET;
const username = process.env.OSP_USER || process.env.SEED_USER;
const password = process.env.OSP_PASSWORD || process.env.SEED_PASSWORD;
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
async function login() {
  await request(`${base}/ospauth/OAuth/Authorize?scope=afo&client_id=${clientId}&redirect_uri=none&response_type=code`);
  const auth = await request(`${base}/OSPAuth/OAuth/Authenticate`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ login: username, password })
  });
  const html = await auth.text();
  const match = html.match(/CODE='([^']+)'/);
  if (!match || match[1] === "notauthorized") throw new Error(`login failed ${auth.status}`);
  const tokenJson = await (await fetch(`${base}/ospauth/Ws/Token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader() },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: match[1],
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: "none"
    })
  })).json();
  if (!tokenJson.successful) throw new Error("token failed");
  return tokenJson.data.access_token;
}

const token = await login();
console.log("login ok (read-only)");

async function api(pathname, body) {
  const response = await fetch(base + pathname, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json", cookie: cookieHeader() },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const json = await response.json();
  if (!json.successful) throw new Error(`${pathname} ${String(json.data || json.msg || "").slice(0, 180)}`);
  return json.data;
}

async function search(xType, field, value) {
  return api("/web9/Ws/search", {
    cmd: "get",
    limit: 50,
    offset: 0,
    searchLogic: "AND",
    search: [{ field, type: "text", operator: "contains", value, values: [value] }],
    networkId: 1,
    multiple: false,
    xType
  });
}

const types = ["room", "rm", "flr", "floor", "flo", "rack", "rck", "eqp", "equipment", "eqpt", "device", "bdg"];
const dicts = {};
for (const xType of types) {
  try {
    const data = await api(`/web9/Ws/getOSPDictionary/1/${xType}`);
    dicts[xType] = Array.isArray(data) ? data : data;
    const fields = Array.isArray(data) ? data : [];
    console.log("dict", xType, fields.length, fields.slice(0, 8).map((row) => `${row.fieldname}:${row.caption}:${row.required}`).join(" | "));
  } catch (error) {
    console.log("dict skip", xType, error.message);
  }
}

try {
  const bdg = await search("bdg", "buildingid", "16433");
  console.log("building search total", bdg.total, "keys", Object.keys((bdg.results || [])[0] || {}));
  fs.writeFileSync(path.join(dataDir, "osp-bdg-16433.json"), JSON.stringify(bdg.results || [], null, 2));
} catch (error) {
  console.log("building search", error.message);
}

const related = [
  ["room", "buildingid", "16433"],
  ["flr", "buildingid", "16433"],
  ["floor", "buildingid", "16433"],
  ["rack", "buildingid", "16433"],
  ["eqp", "buildingid", "16433"],
  ["equipment", "buildingid", "16433"],
  ["device", "buildingid", "16433"],
  ["room", "name", ""],
  ["rack", "name", ""],
  ["eqp", "name", ""]
];
const relatedOut = {};
for (const [xType, field, value] of related) {
  try {
    const data = await search(xType, field, value);
    relatedOut[`${xType}:${field}`] = { total: data.total, sample: (data.results || []).slice(0, 2) };
    console.log("search", xType, field, data.total, Object.keys((data.results || [])[0] || {}).slice(0, 20).join(","));
  } catch (error) {
    console.log("search skip", xType, field, error.message.slice(0, 120));
  }
}

const typeLists = ["roomt", "flrt", "floort", "rackt", "eqpt", "equipmentt", "devicetype", "rmt"];
for (const xType of typeLists) {
  try {
    const data = await search(xType, "name", "");
    console.log("typelist", xType, data.total, (data.results || []).slice(0, 8).map((row) => row.name || row.xName));
    relatedOut[`type:${xType}`] = { total: data.total, sample: (data.results || []).slice(0, 20) };
  } catch (error) {
    console.log("typelist skip", xType, error.message.slice(0, 120));
  }
}

fs.writeFileSync(path.join(dataDir, "osp-isp-dicts.json"), JSON.stringify(dicts, null, 2));
fs.writeFileSync(path.join(dataDir, "osp-isp-related.json"), JSON.stringify(relatedOut, null, 2));
console.log("wrote data/osp-isp-dicts.json");
