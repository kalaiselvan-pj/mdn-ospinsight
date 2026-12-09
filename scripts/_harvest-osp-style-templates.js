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
const headers = { Authorization: `Bearer ${accessToken}`, cookie: cookieHeader() };
console.log("login ok");

async function get(path) {
  const response = await fetch(base + path, { headers });
  const text = await response.text();
  return { status: response.status, text, type: response.headers.get("content-type") };
}

async function api(pathname, body) {
  const response = await fetch(base + pathname, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body || {})
  });
  const text = await response.text();
  try { return { status: response.status, json: JSON.parse(text) }; }
  catch { return { status: response.status, text: text.slice(0, 400) }; }
}

const templates = [
  "/web9/web/T_styleEditorControl",
  "/web9/ospCommon/T_themePolygonStyles",
  "/web9/ospCommon/T_themeLineStyles",
  "/web9/ospCommon/T_themePointStyles",
  "/web9/ospCommon/T_themePolygonStyles.html",
  "/web9/web/T_styleEditorControl.html",
  "/web9/templates/web/T_styleEditorControl",
  "/ospinsight/web/T_styleEditorControl",
  "/web9/webSettings/T_ospStyles",
  "/web9/ospCommon/T_ospStyles"
];

for (const path of templates) {
  const result = await get(path);
  console.log("GET", path, result.status, result.type, result.text.slice(0, 180).replace(/\s+/g, " "));
  if (result.status === 200 && result.text.length > 40 && !result.text.includes("Invalid URL")) {
    const name = path.replace(/\W+/g, "_").replace(/^_+|_+$/g, "");
    fs.writeFileSync(`data/${name}.html`, result.text);
  }
}

const types = ["ap", "bdg", "cab", "db", "sp", "tp", "pln", "planl", "sla", "pole"];
const custom = {};
for (const xType of types) {
  const fields = await api("/web9/WebSettingsWs/getCustomStyleTableFields/", { networkId: 1, xType });
  const rows = await api("/web9/WebSettingsWs/getCustomStylesByType/", { networkId: 1, xType });
  custom[xType] = {
    fields: fields.json?.data ?? fields.json ?? fields,
    rows: rows.json?.data ?? rows.json ?? rows
  };
  console.log("custom", xType, "fields", JSON.stringify(custom[xType].fields).slice(0, 400));
  console.log("custom rows", xType, Array.isArray(custom[xType].rows) ? custom[xType].rows.length : typeof custom[xType].rows, JSON.stringify(custom[xType].rows).slice(0, 400));
}
fs.writeFileSync("data/osp-custom-styles.json", JSON.stringify(custom, null, 2));
console.log("wrote custom styles");
