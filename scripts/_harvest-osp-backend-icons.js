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

const paths = [
  "/js/webSettings.70d2d45bafb3ea6ca0a9.build.js",
  "/web9/js/webSettings.70d2d45bafb3ea6ca0a9.build.js",
  "/ospinsight/js/webSettings.70d2d45bafb3ea6ca0a9.build.js",
  "/templates/home/T_main.html",
  "/templates/webSettings/T_main.html",
  "/templates/webSettings/T_sidebar.html",
  "/templates/webSettings/T_nav.html",
  "/web9/"
];

for (const path of paths) {
  const response = await fetch(base + path, { headers });
  const text = await response.text();
  const ok = response.status === 200 && !text.includes("XHTML 1.0 Strict") && text.length > 80;
  console.log(response.status, path, text.length, ok ? "OK" : text.slice(0, 80).replace(/\s+/g, " "));
  if (ok) {
    const name = path.replace(/\//g, "_").replace(/^_/, "");
    fs.writeFileSync(`data/${name}`, text);
  }
}
