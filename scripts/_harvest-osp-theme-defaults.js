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
    headers: { Authorization: `Bearer ${accessToken}`, "content-type": "application/json", cookie: cookieHeader() },
    body: JSON.stringify(body || {})
  });
  const text = await response.text();
  try { return { status: response.status, json: JSON.parse(text) }; }
  catch { return { status: response.status, text: text.slice(0, 400) }; }
}

const defaults = await api("/web9/themecontroller/getThemeDefaults", {});
const byP = await api("/web9/themecontroller/getThemeDefaultsByStyle", { style: "P" });
const byL = await api("/web9/themecontroller/getThemeDefaultsByStyle", { style: "L" });
const byPT = await api("/web9/themecontroller/getThemeDefaultsByStyle", { style: "PT" });
const points = await api("/web9/themecontroller/getPointDefaults", {});
const sampleStyle = await api("/web9/Ws/getXObjectStyle/1/bdg/1", {});
const sampleCab = await api("/web9/Ws/getXObjectStyle/1/cab/1", {});

console.log("defaults", defaults.status, JSON.stringify(defaults.json).slice(0, 1500));
console.log("P", byP.status, JSON.stringify(byP.json).slice(0, 1500));
console.log("L", byL.status, JSON.stringify(byL.json).slice(0, 1500));
console.log("PT", byPT.status, JSON.stringify(byPT.json).slice(0, 1500));
console.log("points", points.status, JSON.stringify(points.json).slice(0, 800));
console.log("bdg style", sampleStyle.status, JSON.stringify(sampleStyle.json).slice(0, 600));
console.log("cab style", sampleCab.status, JSON.stringify(sampleCab.json).slice(0, 600));

fs.writeFileSync("data/osp-theme-defaults.json", JSON.stringify({
  defaults: defaults.json?.data ?? defaults.json,
  P: byP.json?.data ?? byP.json,
  L: byL.json?.data ?? byL.json,
  PT: byPT.json?.data ?? byPT.json,
  points: points.json?.data ?? points.json
}, null, 2));
console.log("wrote theme defaults");
