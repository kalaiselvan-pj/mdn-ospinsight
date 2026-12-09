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

const catalog = JSON.parse(fs.readFileSync("data/osp-xtype-catalog.json", "utf8"));
const extras = [
  { xType: "ckt", table: "circuit", label: "Circuit" },
  { xType: "circuit", table: "circuit", label: "Circuit" },
  { xType: "cond", table: "conduit", label: "Conduit" },
  { xType: "conduit", table: "conduit", label: "Conduit" },
  { xType: "fiber", table: "fiber", label: "Fiber" },
  { xType: "chassis", table: "chassis", label: "Chassis" },
  { xType: "card", table: "card", label: "Card" },
  { xType: "vault", table: "vault", label: "Vault" },
  { xType: "manhole", table: "manhole", label: "Manhole" },
  { xType: "handhole", table: "handhole", label: "Handhole" },
  { xType: "pad", table: "pad", label: "Pad" },
  { xType: "pedestal", table: "pedestal", label: "Pedestal" },
  { xType: "cabinet", table: "cabinet", label: "Cabinet" },
  { xType: "fdc", table: "fdc", label: "FDC" },
  { xType: "ont", table: "ont", label: "ONT" },
  { xType: "olt", table: "olt", label: "OLT" },
  { xType: "link", table: "link", label: "Link" },
  { xType: "tray", table: "tray", label: "Tray" },
  { xType: "buffer", table: "buffer", label: "Buffer" },
  { xType: "sheath", table: "sheath", label: "Sheath" },
  { xType: "drop", table: "drop", label: "Drop" },
  { xType: "hub", table: "hub", label: "Hub" },
  { xType: "node", table: "node", label: "Node" },
  { xType: "site", table: "site", label: "Site" },
  { xType: "zone", table: "zone", label: "Zone" },
  { xType: "trench", table: "trench", label: "Trench" },
  { xType: "bore", table: "bore", label: "Bore" },
  { xType: "marker", table: "marker", label: "Marker" },
  { xType: "boundary", table: "boundary", label: "Boundary" },
  { xType: "address", table: "address", label: "Address" },
  { xType: "parcel", table: "parcel", label: "Parcel" },
  { xType: "landbase", table: "landbase", label: "Landbase" },
  { xType: "service", table: "service", label: "Service" },
  { xType: "antenna", table: "antenna", label: "Antenna" },
  { xType: "sector", table: "sector", label: "Sector" },
  { xType: "cell", table: "cell", label: "Cell" },
  { xType: "coax", table: "coax", label: "Coax" },
  { xType: "copper", table: "copper", label: "Copper" },
  { xType: "pathway", table: "pathway", label: "Pathway" },
  { xType: "duct", table: "duct", label: "Duct" },
  { xType: "innerduct", table: "innerduct", label: "Innerduct" },
  { xType: "flr", table: "floor", label: "Floor" },
  { xType: "conn", table: "connectivity", label: "Connectivity" },
  { xType: "task", table: "task", label: "Task" },
  { xType: "labor", table: "labor", label: "Labor" },
  { xType: "material", table: "material", label: "Material" }
];

const seen = new Set();
const candidates = [];
for (const item of [...catalog, ...extras]) {
  if (!item.xType || seen.has(item.xType)) continue;
  seen.add(item.xType);
  candidates.push(item);
}

for (const pathname of [
  "/web9/WebSettingsWs/getTableAttributeList",
  "/web9/WebSettingsWs/getTableAttributes",
  "/web9/WebSettingsWs/getXTypes",
  "/web9/WebSettingsWs/getObjectTypes",
  "/web9/dictionarycontroller/get",
  "/web9/Ws/GetFieldsByXType"
]) {
  const result = await api(pathname, { networkId: 1, httpVerb: "get" });
  const keys = result.json ? Object.keys(result.json) : [];
  const dataLen = Array.isArray(result.json?.data) ? result.json.data.length : null;
  console.log("probe", pathname, result.status, keys, dataLen, result.text || "");
}

const skip = new Set(["objectid"]);
const out = {};
const summary = [];
for (const item of candidates) {
  const result = await api("/web9/WebSettingsWs/getTableAttributeDetailList", {
    networkId: 1,
    xObject: { xType: item.xType }
  });
  const rows = Array.isArray(result.json?.data) ? result.json.data : [];
  const ok = result.json?.successful !== false && rows.length > 0;
  summary.push({
    xType: item.xType,
    label: item.label,
    table: item.table,
    status: result.status,
    successful: result.json?.successful,
    rows: rows.length,
    tablename: rows[0]?.tablename || "",
    error: result.json?.error || result.json?.message || ""
  });
  console.log((ok ? "KEEP" : "skip"), item.xType, item.label, rows.length, rows[0]?.tablename || result.json?.error || result.json?.message || result.status);
  if (!ok) continue;
  out[item.xType] = {
    label: item.label,
    rows: rows.map((row) => {
      const rec = { xType: item.xType };
      for (const [key, value] of Object.entries(row || {})) {
        if (skip.has(key)) continue;
        rec[key] = value;
      }
      return rec;
    })
  };
}

fs.writeFileSync("data/osp-table-attributes.json", JSON.stringify(out, null, 2));
fs.writeFileSync("data/osp-table-attribute-types.json", JSON.stringify({
  kept: Object.entries(out).map(([xType, item]) => ({ xType, label: item.label, rows: item.rows.length })),
  summary
}, null, 2));
console.log("wrote", Object.keys(out).length, "types");
