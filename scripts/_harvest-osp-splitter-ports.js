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

async function api(pathname, body, method = "POST") {
  const response = await fetch(base + pathname, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      cookie: cookieHeader()
    },
    body: method === "GET" ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 500) }; }
  return { status: response.status, json };
}

const attempts = [];
function keep(label, result) {
  const data = result.json?.data;
  const size = Array.isArray(data) ? data.length : (data && typeof data === "object" ? Object.keys(data).length : 0);
  attempts.push({
    label,
    status: result.status,
    successful: result.json?.successful,
    msg: result.json?.msg || result.json?.error || null,
    size,
    sample: Array.isArray(data) ? data[0] : data,
    keys: Array.isArray(data) && data[0] ? Object.keys(data[0]) : (data && typeof data === "object" ? Object.keys(data) : []),
    all: Array.isArray(data) ? data : undefined
  });
  console.log(label, result.status, result.json?.successful, Array.isArray(data) ? `rows ${data.length}` : typeof data, result.json?.msg || "");
}

const types = await api("/web9/materialscontroller/materials", { httpVerb: "get", networkId: 1, materialType: "devicetype" });
keep("materials devicetype", types);

const ids = (Array.isArray(types.json?.data) ? types.json.data : []).map((row) => row.xId || row.devicetypeid);
console.log("ids", ids);

const paths = [
  ["/web9/materialscontroller/strands", { httpVerb: "get", networkId: 1, materialType: "devicetype", parentId: 1 }],
  ["/web9/materialscontroller/ports", { httpVerb: "get", networkId: 1, materialType: "devicetype", parentId: 1 }],
  ["/web9/materialscontroller/connectivity", { httpVerb: "get", networkId: 1, materialType: "devicetype", parentId: 1 }],
  ["/web9/materialscontroller/connections", { httpVerb: "get", networkId: 1, materialType: "devicetype", parentId: 1 }],
  ["/web9/Ws/getOSPObjects", { networkId: 1, xType: "deviceport", where: "devicetypeid=1" }],
  ["/web9/Ws/getOSPObjects", { networkId: 1, xType: "dtp" }],
  ["/web9/Ws/getOSPDictionary/1/deviceport", null, "GET"],
  ["/web9/Ws/getOSPDictionary/1/dtp", null, "GET"],
  ["/web9/Ws/getOSPDictionary/1/deviceports", null, "GET"],
  ["/web9/Ws/getOSPDictionary/1/port", null, "GET"]
];

for (const [path, body, method] of paths) {
  keep(`${method || "POST"} ${path} ${JSON.stringify(body || {})}`.slice(0, 160), await api(path, body, method || "POST"));
}

for (const id of ids.slice(0, 4)) {
  const bodies = [
    ["/web9/materialscontroller/materials", { httpVerb: "get", networkId: 1, materialType: "devicetype", id }],
    ["/web9/materialscontroller/materials", { httpVerb: "get", networkId: 1, materialType: "deviceport", parentId: id }],
    ["/web9/materialscontroller/materials", { httpVerb: "get", networkId: 1, materialType: "dtp", parentId: id }],
    ["/web9/materialscontroller/materials", { httpVerb: "get", networkId: 1, materialType: "port", parentId: id, parentType: "devicetype" }],
    ["/web9/materialscontroller/strands", { httpVerb: "get", networkId: 1, xType: "devicetype", xId: id }],
    ["/web9/materialscontroller/ports", { httpVerb: "get", networkId: 1, xType: "devicetype", xId: id }],
    ["/web9/Ws/getRelated", { networkId: 1, xType: "devicetype", xId: id, related: "ports" }],
    ["/web9/Ws/getRelated", { networkId: 1, xType: "devicetype", xId: id }],
    ["/web9/Ws/getOSPObject", { networkId: 1, xType: "devicetype", xId: id }],
    ["/web9/Ws/defaults", { networkId: 1, s1: `deviceport_${id}` }]
  ];
  for (const [path, body] of bodies) {
    keep(`id${id} ${path} ${Object.keys(body).join(",")}`, await api(path, body));
  }
}

fs.writeFileSync("data/osp-splitter-ports.json", JSON.stringify(attempts, null, 2));
console.log("wrote data/osp-splitter-ports.json", attempts.length);
