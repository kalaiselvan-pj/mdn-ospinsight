import dotenv from "dotenv";
import { pool } from "../server/db.js";
import { geometryBounds, styleFor } from "./geo.js";

dotenv.config();

const base = (process.env.OSP_BASE_URL || "http://103.84.132.26").replace(/\/$/, "");
const clientId = process.env.OSP_CLIENT_ID;
const clientSecret = process.env.OSP_CLIENT_SECRET;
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
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}
async function request(url, options = {}, hops = 0) {
  const response = await fetch(url, { ...options, redirect: "manual", headers: { ...(options.headers || {}), cookie: cookieHeader() } });
  storeCookies(response);
  if ([301, 302, 303, 307, 308].includes(response.status) && hops < 5) {
    return request(new URL(response.headers.get("location"), url).href, { method: "GET" }, hops + 1);
  }
  return response;
}
async function login() {
  jar.clear();
  await request(`${base}/ospauth/OAuth/Authorize?scope=afo&client_id=${clientId}&redirect_uri=none&response_type=code`);
  const auth = await request(`${base}/OSPAuth/OAuth/Authenticate`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ login: process.env.OSP_USER || "", password: process.env.OSP_PASSWORD || "" })
  });
  const html = await auth.text();
  const match = html.match(/CODE='([^']+)'/);
  if (!match || match[1] === "notauthorized") throw new Error("login failed");
  const tokenResponse = await fetch(`${base}/ospauth/Ws/Token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader() },
    body: new URLSearchParams({
      grant_type: "authorization_code", code: match[1], client_id: clientId, client_secret: clientSecret, redirect_uri: "none"
    })
  });
  return (await tokenResponse.json()).data.access_token;
}

const token = await login();
async function api(pathname, body) {
  const response = await fetch(base + pathname, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const json = await response.json();
  if (!json.successful) throw new Error(`${pathname} ${String(json.data || "").slice(0, 120)}`);
  return json.data;
}

async function searchAll(xType, field, value) {
  const rows = [];
  let offset = 0;
  let total = Infinity;
  while (offset < total) {
    const data = await api("/web9/Ws/search", {
      cmd: "get", limit: 200, offset, searchLogic: "AND",
      search: [{ field, type: "text", operator: "contains", value, values: [value] }],
      networkId: 1, multiple: false, xType
    });
    total = Number(data.total || 0);
    const batch = data.results || [];
    rows.push(...batch);
    offset += batch.length;
    if (!batch.length) break;
  }
  return rows;
}

const ID_FIELDS = { bdg: "buildingid", ap: "access_pointid", cab: "cableid", sp: "enclosureid", tp: "fibermngrid" };
const cities = ["Hithadhoo", "Feydhoo", "Maradhoo", "Hulhudhoo", "Meedhoo", "Gan", "Hulhumeedhoo"];
const types = ["bdg", "ap", "cab", "sp", "tp"];
const networkId = (await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1")).rows[0].id;
const seen = new Set();
let inserted = 0;
let updated = 0;

for (const xType of types) {
  const byId = new Map();
  for (const city of cities) {
    try {
      const rows = await searchAll(xType, "city", city);
      console.log(xType, city, rows.length);
      for (const row of rows) byId.set(Number(row[ID_FIELDS[xType]] || row.objectid || 0), row);
    } catch (error) {
      console.log(xType, city, "skip", error.message);
    }
  }
  for (const [sourceId, properties] of byId) {
    if (!sourceId || seen.has(`${xType}:${sourceId}`)) continue;
    seen.add(`${xType}:${sourceId}`);
    let lat = Number(properties.gpslatitude);
    let lng = Number(properties.gpslongitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lng > 72 && lng < 75 && lat < 0) lat = Math.abs(lat);
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const geometry = { type: "Point", coordinates: [lng, lat] };
    const bounds = geometryBounds(geometry);
    if (!bounds) continue;
    const name = String(properties.name || `${xType} ${sourceId}`);
    const result = await pool.query(
      `INSERT INTO features (
        network_id, x_type, source_id, name, geometry, properties, style,
        min_lng, min_lat, max_lng, max_lat, centroid_lng, centroid_lat
      ) VALUES (
        $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb,
        $8, $9, $10, $11, $12, $13
      )
      ON CONFLICT (network_id, x_type, source_id) WHERE source_id IS NOT NULL
      DO UPDATE SET
        name = EXCLUDED.name,
        properties = EXCLUDED.properties,
        geometry = CASE WHEN features.geometry->>'type' = 'Point' THEN EXCLUDED.geometry ELSE features.geometry END,
        min_lng = LEAST(features.min_lng, EXCLUDED.min_lng),
        min_lat = LEAST(features.min_lat, EXCLUDED.min_lat),
        max_lng = GREATEST(features.max_lng, EXCLUDED.max_lng),
        max_lat = GREATEST(features.max_lat, EXCLUDED.max_lat)
      RETURNING (xmax = 0) AS inserted`,
      [
        networkId, xType, sourceId, name,
        JSON.stringify(geometry), JSON.stringify(properties), JSON.stringify(styleFor(xType, properties)),
        bounds.minLng, bounds.minLat, bounds.maxLng, bounds.maxLat, bounds.centroidLng, bounds.centroidLat
      ]
    );
    if (result.rows[0]?.inserted) inserted += 1;
    else updated += 1;
  }
}

const counts = await pool.query("SELECT count(*)::int AS n FROM features");
const addu = await pool.query("SELECT count(*)::int AS n FROM features WHERE centroid_lat BETWEEN 0.5 AND 1");
console.log({ inserted, updated, total: counts.rows[0].n, addu: addu.rows[0].n });
await pool.end();
