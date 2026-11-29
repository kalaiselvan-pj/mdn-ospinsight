import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { pool } from "../server/db.js";
import { geometryBounds, styleFor, toWgs84Geometry } from "./geo.js";

dotenv.config();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(root, "data");
const base = (process.env.OSP_BASE_URL || "http://103.84.132.26").replace(/\/$/, "");
const clientId = process.env.OSP_CLIENT_ID;
const clientSecret = process.env.OSP_CLIENT_SECRET;
const ORIGIN = 20037508.342789244;
fs.mkdirSync(dataDir, { recursive: true });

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

let accessToken = "";
async function api(pathname, body, attempt = 0) {
  const response = await fetch(base + pathname, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`${pathname} non-json ${response.status}`); }
  if (!json.successful) {
    const message = String(json.data || json.msg || "request failed");
    if (attempt < 1 && /token|unauthorized|session/i.test(message)) {
      accessToken = await login();
      return api(pathname, body, attempt + 1);
    }
    throw new Error(`${pathname} ${message.slice(0, 180)}`);
  }
  return json.data;
}

function lngLatToMercator(lng, lat) {
  return [(lng / 180) * ORIGIN, Math.log(Math.tan((90 + lat) * Math.PI / 360)) / Math.PI * ORIGIN];
}
function rectangle(minX, minY, maxX, maxY) {
  return { type: "Polygon", coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]] };
}
function negateLat(geometry) {
  if (!geometry) return geometry;
  const flip = (coords) => {
    if (!Array.isArray(coords)) return coords;
    if (typeof coords[0] === "number") return [coords[0], -Math.abs(coords[1])];
    return coords.map(flip);
  };
  return { ...geometry, coordinates: flip(geometry.coordinates) };
}
function isAddu(lat, lng) {
  const latN = Number(lat);
  const lngN = Number(lng);
  return Number.isFinite(latN) && Number.isFinite(lngN) && lngN >= 73.04 && lngN <= 73.30 && latN >= -0.78 && latN <= -0.52;
}
function featuresFromMapData(data) {
  if (Array.isArray(data)) {
    return data.map((item) => ({
      xType: item.xType, xId: Number(item.xId), xName: item.xName || "",
      geometry: toWgs84Geometry(item.xGeo)
    }));
  }
  if (data && Array.isArray(data.features)) {
    return data.features.map((feature) => {
      const [xType, xId] = String(feature.id || "").split(".");
      const xObject = feature.properties && feature.properties.xObject;
      return {
        xType: xType || xObject?.xType,
        xId: Number(xId || xObject?.xId),
        xName: xObject?.xName || feature.properties?.name || "",
        geometry: toWgs84Geometry(feature.geometry)
      };
    }).filter((feature) => feature.xType && feature.xId);
  }
  return [];
}

async function collectLayer(layer, bbox) {
  const found = new Map();
  let requests = 0;
  async function walk(minX, minY, maxX, maxY, depth) {
    requests += 1;
    const data = await api("/web9/Ws/getMapData", {
      networkId: 1, layer, boundsGeo: rectangle(minX, minY, maxX, maxY),
      render: 0, showCompletedFieldNotes: 0, includeInsidePlant: true
    });
    const features = featuresFromMapData(data);
    const width = maxX - minX;
    const height = maxY - minY;
    if (depth < 6 && (features.length >= 250 || width > 2500 || height > 2500) && width > 80 && height > 80) {
      const midX = (minX + maxX) / 2;
      const midY = (minY + maxY) / 2;
      await walk(minX, minY, midX, midY, depth + 1);
      await walk(midX, minY, maxX, midY, depth + 1);
      await walk(minX, midY, midX, maxY, depth + 1);
      await walk(midX, midY, maxX, maxY, depth + 1);
      return;
    }
    for (const feature of features) found.set(`${feature.xType}:${feature.xId}`, feature);
  }
  await walk(bbox[0], bbox[1], bbox[2], bbox[3], 0);
  console.log(`map ${layer}: ${found.size} in ${requests} requests`);
  return [...found.values()];
}

async function searchAll(xType, field) {
  const rows = [];
  let offset = 0;
  let total = Infinity;
  while (offset < total) {
    let data;
    try {
      data = await api("/web9/Ws/search", {
        cmd: "get", limit: 200, offset, searchLogic: "AND",
        search: [{ field, type: "text", operator: "contains", value: "", values: [""] }],
        networkId: 1, multiple: false, xType
      });
    } catch (error) {
      console.log(`search ${xType} skipped: ${error.message}`);
      return rows;
    }
    total = Number(data.total || 0);
    const batch = data.results || [];
    rows.push(...batch);
    offset += batch.length;
    if (!batch.length) break;
    if (offset % 1000 === 0) console.log(`search ${xType} ${offset}/${total}`);
  }
  console.log(`search ${xType}: ${rows.length}`);
  return rows;
}

const ID_FIELDS = {
  bdg: "buildingid", ap: "access_pointid", cab: "cableid", sp: "enclosureid",
  tp: "fibermngrid", planl: "planlineid", planp: "planpointid", pole: "poleid"
};

async function upsertRow(networkId, xType, sourceId, name, geometry, properties, replacePointOnly = false) {
  const bounds = geometryBounds(geometry);
  if (!bounds || !sourceId) return "skip";
  const geomSql = replacePointOnly
    ? `geometry = CASE WHEN features.geometry->>'type' = 'Point' THEN EXCLUDED.geometry ELSE features.geometry END`
    : `geometry = EXCLUDED.geometry`;
  const result = await pool.query(
    `INSERT INTO features (
      network_id, x_type, source_id, name, geometry, properties, style,
      min_lng, min_lat, max_lng, max_lat, centroid_lng, centroid_lat
    ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13)
    ON CONFLICT (network_id, x_type, source_id) WHERE source_id IS NOT NULL
    DO UPDATE SET
      name = EXCLUDED.name,
      properties = CASE WHEN jsonb_typeof(EXCLUDED.properties) = 'object'
        AND EXCLUDED.properties <> '{"name": ""}'::jsonb THEN EXCLUDED.properties ELSE features.properties END,
      ${geomSql},
      min_lng = EXCLUDED.min_lng, min_lat = EXCLUDED.min_lat,
      max_lng = EXCLUDED.max_lng, max_lat = EXCLUDED.max_lat,
      centroid_lng = EXCLUDED.centroid_lng, centroid_lat = EXCLUDED.centroid_lat,
      updated_at = now()
    RETURNING (xmax = 0) AS inserted`,
    [
      networkId, xType, sourceId, name,
      JSON.stringify(geometry), JSON.stringify(properties || {}), JSON.stringify(styleFor(xType, properties || {})),
      bounds.minLng, bounds.minLat, bounds.maxLng, bounds.maxLat, bounds.centroidLng, bounds.centroidLat
    ]
  );
  return result.rows[0]?.inserted ? "insert" : "update";
}

async function restoreAdduOntoGpon() {
  const gpon = await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1");
  const gponId = gpon.rows[0]?.id;
  if (!gponId) throw new Error("No GPON network");
  const extra = await pool.query("SELECT id FROM networks WHERE id <> $1", [gponId]);
  const misplaced = await pool.query(`
    SELECT id, geometry, properties FROM features
    WHERE centroid_lng BETWEEN 73.04 AND 73.30 AND centroid_lat BETWEEN 0.50 AND 0.80
  `);
  for (const row of misplaced.rows) {
    const geometry = negateLat(row.geometry);
    const bounds = geometryBounds(geometry);
    if (!bounds) continue;
    const properties = { ...(row.properties || {}) };
    if (Number(properties.gpslatitude) > 0 && Number(properties.gpslatitude) < 1) {
      properties.gpslatitude = String(-Math.abs(Number(properties.gpslatitude)));
    }
    await pool.query(
      `UPDATE features SET
        geometry = $2::jsonb, properties = $3::jsonb,
        min_lng = $4, min_lat = $5, max_lng = $6, max_lat = $7,
        centroid_lng = $8, centroid_lat = $9
       WHERE id = $1`,
      [row.id, JSON.stringify(geometry), JSON.stringify(properties),
        bounds.minLng, bounds.minLat, bounds.maxLng, bounds.maxLat, bounds.centroidLng, bounds.centroidLat]
    );
  }
  console.log("moved Addu coords south", misplaced.rowCount);
  for (const row of extra.rows) {
    await pool.query("UPDATE features SET network_id = $1 WHERE network_id = $2", [gponId, row.id]);
    await pool.query("DELETE FROM bookmarks WHERE network_id = $1", [row.id]);
    await pool.query("DELETE FROM catalog_items WHERE network_id = $1", [row.id]);
    await pool.query("DELETE FROM field_notes WHERE network_id = $1", [row.id]);
    await pool.query("DELETE FROM alarms WHERE network_id = $1", [row.id]);
    await pool.query("DELETE FROM networks WHERE id = $1", [row.id]);
  }
  await pool.query(
    `UPDATE networks SET boundary = $2::jsonb WHERE id = $1`,
    [gponId, JSON.stringify({
      type: "Polygon",
      coordinates: [[[73.50, 4.16], [73.58, 4.16], [73.58, 4.23], [73.50, 4.23], [73.50, 4.16]]]
    })]
  );
  console.log("Addu City network removed; features are on GPON");
  return gponId;
}

accessToken = await login();
console.log("OSPInsight login ok");
const networkId = await restoreAdduOntoGpon();

const south = { minLng: 73.04, minLat: -0.78, maxLng: 73.30, maxLat: -0.52 };
const [minX, minY] = lngLatToMercator(south.minLng, south.minLat);
const [maxX, maxY] = lngLatToMercator(south.maxLng, south.maxLat);
const bbox = [Math.min(minX, maxX), Math.min(minY, maxY), Math.max(minX, maxX), Math.max(minY, maxY)];

const layers = ["bdg", "ap", "cab", "sp", "tp", "planl", "planp", "pole", "sla", "db", "pln"];
const geometries = {};
let mapInsert = 0;
let mapUpdate = 0;
for (const layer of layers) {
  try {
    geometries[layer] = await collectLayer(layer, bbox);
  } catch (error) {
    console.log(`map ${layer} skipped: ${error.message}`);
    geometries[layer] = [];
  }
  for (const feature of geometries[layer]) {
    const status = await upsertRow(
      networkId, feature.xType || layer, Number(feature.xId),
      feature.xName || `${layer} ${feature.xId}`, feature.geometry, { name: feature.xName || "" }
    );
    if (status === "insert") mapInsert += 1;
    if (status === "update") mapUpdate += 1;
  }
}
fs.writeFileSync(path.join(dataDir, "addu-geometries.json"), JSON.stringify(geometries));
console.log("map upsert", { mapInsert, mapUpdate, harvested: Object.fromEntries(Object.entries(geometries).map(([k, v]) => [k, v.length])) });

const searchPlan = [
  ["bdg", "name"], ["ap", "name"], ["tp", "name"], ["sp", "name"], ["cab", "cableid"],
  ["planl", "name"], ["planp", "name"], ["pole", "name"]
];
let searchInsert = 0;
let searchUpdate = 0;
for (const [xType, field] of searchPlan) {
  const rows = await searchAll(xType, field);
  const idField = ID_FIELDS[xType];
  for (const row of rows) {
    const lat = Number(row.gpslatitude);
    const lng = Number(row.gpslongitude);
    if (!isAddu(lat, lng)) continue;
    const sourceId = Number(row[idField]);
    const geometry = { type: "Point", coordinates: [lng, lat] };
    const status = await upsertRow(
      networkId, xType, sourceId, row.name || `${xType} ${sourceId}`, geometry, row, true
    );
    if (status === "insert") searchInsert += 1;
    if (status === "update") searchUpdate += 1;
  }
}
console.log("search upsert", { searchInsert, searchUpdate });

const summary = await pool.query(`
  SELECT
    count(*)::int AS total,
    count(*) FILTER (WHERE centroid_lat BETWEEN 0.5 AND 1)::int AS north_wrong,
    count(*) FILTER (WHERE centroid_lat BETWEEN -0.78 AND -0.52)::int AS addu
  FROM features
`);
const types = await pool.query("SELECT x_type, count(*)::int AS n FROM features GROUP BY 1 ORDER BY n DESC");
console.log("done", summary.rows[0], types.rows);
await pool.end();
