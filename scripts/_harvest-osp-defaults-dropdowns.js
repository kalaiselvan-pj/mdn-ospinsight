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
    headers: { Authorization: `Bearer ${accessToken}`, "content-type": "application/json", cookie: cookieHeader() },
    body: JSON.stringify(body)
  });
  const text = await response.text();
  try {
    return { status: response.status, json: JSON.parse(text) };
  } catch {
    return { status: response.status, text: text.slice(0, 400) };
  }
}

const names = await api("/web9/WebSettingsWs/getDefaultsXObjectNames/1", {});
console.log("default names", names.status, names.json?.successful, Array.isArray(names.json?.data) ? names.json.data.length : names.json);
if (Array.isArray(names.json?.data) && names.json.data[0]) {
  console.log("sample name", JSON.stringify(names.json.data[0]));
  console.log("keys", Object.keys(names.json.data[0]));
}

const dropdowns = await api("/web9/DropdownsController/dropdowns", { networkId: 1, httpVerb: "get" });
const list = Array.isArray(dropdowns.json?.data) ? dropdowns.json.data : [];
console.log("dropdowns", dropdowns.status, dropdowns.json?.successful, list.length, dropdowns.text || "");
if (list[0]) console.log("sample dropdown", JSON.stringify(list[0]));

const items = {};
for (const item of list) {
  const result = await api("/web9/DropdownsController/dropdownitems", {
    networkId: 1,
    dropdown: item,
    httpVerb: "get"
  });
  const rows = Array.isArray(result.json?.data) ? result.json.data : [];
  const key = item.name || item.s1 || item.dropdown || item.xName || item.id || JSON.stringify(item).slice(0, 40);
  items[key] = { dropdown: item, rows };
  console.log("items", key, rows.length, rows[0] ? JSON.stringify(rows[0]).slice(0, 180) : result.json?.msg || result.status);
}

fs.writeFileSync("data/osp-default-names.json", JSON.stringify(names.json?.data || names.json || names, null, 2));
fs.writeFileSync("data/osp-dropdowns.json", JSON.stringify({ list, items }, null, 2));
console.log("wrote default names and dropdowns");
