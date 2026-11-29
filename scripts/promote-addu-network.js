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
  return [...jar.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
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
  if (!match || match[1] === "notauthorized") throw new Error(`OSPInsight login failed (${auth.status})`);
  const tokenResponse = await fetch(`${base}/ospauth/Ws/Token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader() },
    body: new URLSearchParams({
      grant_type: "authorization_code", code: match[1],
      client_id: clientId, client_secret: clientSecret, redirect_uri: "none"
    })
  });
  const tokenJson = await tokenResponse.json();
  if (!tokenJson.successful || !tokenJson.data?.access_token) throw new Error("Token exchange failed");
  return tokenJson.data.access_token;
}

const accessToken = await login();
console.log("OSPInsight login ok");

async function api(pathname, body) {
  const response = await fetch(base + pathname, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(body || {})
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`${pathname} non-json ${response.status}`); }
  if (!json.successful) throw new Error(`${pathname} ${String(json.data || json.msg || "").slice(0, 180)}`);
  return json.data;
}

const ID_FIELDS = {
  bdg: "buildingid", ap: "access_pointid", cab: "cableid", sp: "enclosureid",
  tp: "fibermngrid", planl: "planlineid", planp: "planpointid", pole: "poleid"
};
const CITIES = ["Hithadhoo", "Feydhoo", "Maradhoo", "Hulhudhoo", "Meedhoo", "Gan", "Hulhumeedhoo", "Addu"];
const TYPES = ["bdg", "ap", "cab", "sp", "tp"];

function isAddu(lat, lng) {
  const absLat = Math.abs(Number(lat));
  const absLng = Number(lng);
  return Number.isFinite(absLat) && Number.isFinite(absLng) && absLng >= 73.04 && absLng <= 73.30 && absLat >= 0.52 && absLat <= 0.78;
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

const gpon = await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1");
const gponId = gpon.rows[0]?.id;
if (!gponId) throw new Error("No GPON network");

await pool.query(
  `UPDATE networks SET boundary = $2::jsonb WHERE id = $1`,
  [gponId, JSON.stringify({
    type: "Polygon",
    coordinates: [[[73.50, 4.16], [73.58, 4.16], [73.58, 4.23], [73.50, 4.23], [73.50, 4.16]]]
  })]
);

const existingAddu = await pool.query("SELECT id FROM networks WHERE lower(name) LIKE '%addu%' LIMIT 1");
let adduId = existingAddu.rows[0]?.id;
if (!adduId) {
  const created = await pool.query(
    `INSERT INTO networks (name, designation, version, boundary)
     VALUES ('Addu City', 'Production', '8.5.0.22', $1::jsonb)
     RETURNING id`,
    [JSON.stringify({
      type: "Polygon",
      coordinates: [[[73.08, 0.57], [73.25, 0.57], [73.25, 0.72], [73.08, 0.72], [73.08, 0.57]]]
    })]
  );
  adduId = created.rows[0].id;
}

const moved = await pool.query(
  `UPDATE features SET network_id = $1
   WHERE network_id = $2
     AND centroid_lng BETWEEN 73.04 AND 73.30
     AND centroid_lat BETWEEN 0.50 AND 0.80
   RETURNING id`,
  [adduId, gponId]
);
console.log("moved to Addu City", moved.rowCount);

let inserted = 0;
let updated = 0;
const seen = new Set();

for (const xType of TYPES) {
  const byId = new Map();
  for (const city of CITIES) {
    try {
      const rows = await searchAll(xType, "city", city);
      console.log("city", xType, city, rows.length);
      for (const row of rows) {
        const sourceId = Number(row[ID_FIELDS[xType]] || row.objectid || 0);
        if (sourceId) byId.set(sourceId, row);
      }
    } catch (error) {
      console.log("city", xType, city, "skip", error.message);
    }
    try {
      const rows = await searchAll(xType, "name", city);
      console.log("name", xType, city, rows.length);
      for (const row of rows) {
        const sourceId = Number(row[ID_FIELDS[xType]] || row.objectid || 0);
        if (sourceId) byId.set(sourceId, row);
      }
    } catch (error) {
      console.log("name", xType, city, "skip", error.message);
    }
  }
  for (const [sourceId, properties] of byId) {
    const key = `${xType}:${sourceId}`;
    if (!sourceId || seen.has(key)) continue;
    seen.add(key);
    let lat = Number(properties.gpslatitude);
    let lng = Number(properties.gpslongitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lng > 72 && lng < 75 && lat < 0) lat = Math.abs(lat);
    if (!isAddu(lat, lng) && !CITIES.some((city) => String(properties.city || properties.name || "").toLowerCase().includes(city.toLowerCase()))) continue;
    if (!isAddu(lat, lng)) continue;
    const geometry = { type: "Point", coordinates: [lng, lat] };
    const bounds = geometryBounds(geometry);
    if (!bounds) continue;
    const name = String(properties.name || `${xType} ${sourceId}`);
    const result = await pool.query(
      `INSERT INTO features (
        network_id, x_type, source_id, name, geometry, properties, style,
        min_lng, min_lat, max_lng, max_lat, centroid_lng, centroid_lat
      ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13)
      ON CONFLICT (network_id, x_type, source_id) WHERE source_id IS NOT NULL
      DO UPDATE SET
        name = EXCLUDED.name,
        properties = EXCLUDED.properties,
        geometry = CASE WHEN features.geometry->>'type' = 'Point' THEN EXCLUDED.geometry ELSE features.geometry END,
        min_lng = LEAST(features.min_lng, EXCLUDED.min_lng),
        min_lat = LEAST(features.min_lat, EXCLUDED.min_lat),
        max_lng = GREATEST(features.max_lng, EXCLUDED.max_lng),
        max_lat = GREATEST(features.max_lat, EXCLUDED.max_lat),
        centroid_lng = EXCLUDED.centroid_lng,
        centroid_lat = EXCLUDED.centroid_lat,
        updated_at = now()
      RETURNING (xmax = 0) AS inserted`,
      [
        adduId, xType, sourceId, name,
        JSON.stringify(geometry), JSON.stringify(properties), JSON.stringify(styleFor(xType, properties)),
        bounds.minLng, bounds.minLat, bounds.maxLng, bounds.maxLat, bounds.centroidLng, bounds.centroidLat
      ]
    );
    if (result.rows[0]?.inserted) inserted += 1;
    else updated += 1;
  }
}

const extent = await pool.query(`
  SELECT
    min(min_lng) AS min_lng, min(min_lat) AS min_lat,
    max(max_lng) AS max_lng, max(max_lat) AS max_lat,
    count(*)::int AS n
  FROM features WHERE network_id = $1
`, [adduId]);
const box = extent.rows[0];
if (box.n) {
  const padLng = 0.01;
  const padLat = 0.01;
  const minLng = Number(box.min_lng) - padLng;
  const minLat = Number(box.min_lat) - padLat;
  const maxLng = Number(box.max_lng) + padLng;
  const maxLat = Number(box.max_lat) + padLat;
  await pool.query(
    "UPDATE networks SET boundary = $2::jsonb WHERE id = $1",
    [adduId, JSON.stringify({
      type: "Polygon",
      coordinates: [[[minLng, minLat], [maxLng, minLat], [maxLng, maxLat], [minLng, maxLat], [minLng, minLat]]]
    })]
  );
}

const bookmark = await pool.query(
  "SELECT id FROM bookmarks WHERE network_id = $1 AND name = 'Addu City' LIMIT 1",
  [adduId]
);
if (!bookmark.rowCount && box.n) {
  await pool.query(
    `INSERT INTO bookmarks (network_id, name, lng, lat, zoom, created_by)
     VALUES ($1, 'Addu City', $2, $3, 13, 'system')`,
    [adduId, (Number(box.min_lng) + Number(box.max_lng)) / 2, (Number(box.min_lat) + Number(box.max_lat)) / 2]
  );
}

const summary = await pool.query(`
  SELECT n.id, n.name, count(f.id)::int AS features
  FROM networks n
  LEFT JOIN features f ON f.network_id = n.id
  GROUP BY n.id, n.name
  ORDER BY n.id
`);
const types = await pool.query(
  "SELECT x_type, count(*)::int AS n FROM features WHERE network_id = $1 GROUP BY 1 ORDER BY n DESC",
  [adduId]
);
console.log("city upsert", { inserted, updated });
console.log("networks", summary.rows);
console.log("addu types", types.rows);
await pool.end();
