import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { pool } from "../server/db.js";
import { geometryBounds, styleFor, toWgs84Geometry, mercatorToLngLat } from "./geo.js";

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
      grant_type: "authorization_code",
      code: match[1],
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: "none"
    })
  });
  const tokenJson = await tokenResponse.json();
  if (!tokenJson.successful || !tokenJson.data?.access_token) throw new Error("Token exchange failed");
  return tokenJson.data.access_token;
}

let accessToken = "";

async function api(pathname, body, attempt = 0) {
  const response = await fetch(base + pathname, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {
    throw new Error(`${pathname} non-json ${response.status} ${text.slice(0, 80)}`);
  }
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
  const x = (lng / 180) * ORIGIN;
  const y = Math.log(Math.tan((90 + lat) * Math.PI / 360)) / Math.PI * ORIGIN;
  return [x, y];
}

function rectangle(minX, minY, maxX, maxY) {
  return { type: "Polygon", coordinates: [[[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]]] };
}

function featuresFromMapData(data) {
  if (Array.isArray(data)) {
    return data.map((item) => ({
      xType: item.xType,
      xId: Number(item.xId),
      xName: item.xName || "",
      geometry: toWgs84Geometry(item.xGeo)
    }));
  }
  if (data && Array.isArray(data.features)) {
    return data.features.map((feature) => {
      const id = String(feature.id || "");
      const [xType, xId] = id.split(".");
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
      networkId: 1,
      layer,
      boundsGeo: rectangle(minX, minY, maxX, maxY),
      render: 1,
      showCompletedFieldNotes: 0,
      includeInsidePlant: true
    });
    const features = featuresFromMapData(data);
    const width = maxX - minX;
    const height = maxY - minY;
    if (features.length >= 500 && depth < 14 && width > 8 && height > 8) {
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
  console.log(`${layer}: ${found.size} geometries in ${requests} requests`);
  return [...found.values()];
}

function flipMaldivesLat(geometry) {
  if (!geometry) return geometry;
  const pair = (function first(coords) {
    if (!Array.isArray(coords)) return null;
    if (typeof coords[0] === "number") return coords;
    return first(coords[0]);
  })(geometry.coordinates);
  if (!pair) return geometry;
  const [lng, lat] = pair;
  if (!(lng > 72 && lng < 75 && lat < 0)) return geometry;
  const flip = (coords) => {
    if (!Array.isArray(coords)) return coords;
    if (typeof coords[0] === "number") return [coords[0], Math.abs(coords[1])];
    return coords.map(flip);
  };
  return { ...geometry, coordinates: flip(geometry.coordinates) };
}

function displayName(xType, properties, fallback) {
  return String(properties.name || properties.xName || fallback || xType).trim();
}

async function repairSouthFeatures() {
  console.log("leave Addu at southern latitude");
}

async function upsertFeatures(networkId, geometries) {
  const records = [];
  for (const [xType, geometryRows] of Object.entries(geometries)) {
    for (const feature of geometryRows) {
      const geometry = feature.geometry;
      if (!geometry) continue;
      const bounds = geometryBounds(geometry);
      if (!bounds) continue;
      const properties = { name: feature.xName || "" };
      records.push({
        networkId,
        xType,
        sourceId: Number(feature.xId),
        name: displayName(xType, properties, feature.xName),
        geometry,
        properties,
        style: styleFor(xType, properties),
        ...bounds
      });
    }
  }
  const client = await pool.connect();
  let inserted = 0;
  try {
    await client.query("BEGIN");
    for (const row of records) {
      const result = await client.query(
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
          geometry = EXCLUDED.geometry,
          min_lng = EXCLUDED.min_lng,
          min_lat = EXCLUDED.min_lat,
          max_lng = EXCLUDED.max_lng,
          max_lat = EXCLUDED.max_lat,
          centroid_lng = EXCLUDED.centroid_lng,
          centroid_lat = EXCLUDED.centroid_lat,
          updated_at = now()
        RETURNING (xmax = 0) AS inserted`,
        [
          row.networkId, row.xType, row.sourceId, row.name,
          JSON.stringify(row.geometry), JSON.stringify(row.properties), JSON.stringify(row.style),
          row.minLng, row.minLat, row.maxLng, row.maxLat, row.centroidLng, row.centroidLat
        ]
      );
      if (result.rows[0]?.inserted) inserted += 1;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return { total: records.length, inserted };
}

async function expandBoundary(networkId) {
  const extent = await pool.query(`
    SELECT min(min_lng) AS min_lng, min(min_lat) AS min_lat,
           max(max_lng) AS max_lng, max(max_lat) AS max_lat
    FROM features WHERE network_id = $1
  `, [networkId]);
  const row = extent.rows[0];
  if (!row || row.min_lng == null) return;
  const pad = 0.02;
  const boundary = {
    type: "MultiPolygon",
    coordinates: [
      [[
        [73.49, 4.15], [73.59, 4.15], [73.59, 4.24], [73.49, 4.24], [73.49, 4.15]
      ]],
      [[
        [73.05, 0.55], [73.27, 0.55], [73.27, 0.75], [73.05, 0.75], [73.05, 0.55]
      ]]
    ]
  };
  await pool.query("UPDATE networks SET boundary = $2::jsonb WHERE id = $1", [networkId, JSON.stringify(boundary)]);
  console.log("boundary updated", {
    dataExtent: [row.min_lng, row.min_lat, row.max_lng, row.max_lat]
  });
}

accessToken = await login();
console.log("OSPInsight login ok");

const network = await api("/web9/Ws/openNtk/1");
fs.writeFileSync(path.join(dataDir, "network.json"), JSON.stringify(network));
const bbox = network.xGeo?.bbox;
console.log("network", network.xName, "bbox", bbox);
if (Array.isArray(bbox) && bbox.length >= 4) {
  console.log("bbox wgs", mercatorToLngLat(bbox[0], bbox[1]), mercatorToLngLat(bbox[2], bbox[3]));
}

for (const path of ["/web9/Ws/getNetworkList", "/OspReportsWs/getNetworkList", "/OspReportsWs/GetOSPReportsNetworkList"]) {
  try {
    const list = await api(path, path.startsWith("/web9") ? undefined : {});
    console.log("networks", path, JSON.stringify(list).slice(0, 800));
  } catch (error) {
    console.log("networks skip", path, error.message);
  }
}
try {
  const search = await api("/web9/Ws/search", {
    cmd: "get",
    limit: 20,
    offset: 0,
    searchLogic: "AND",
    search: [{ field: "name", type: "text", operator: "contains", value: "Addu", values: ["Addu"] }],
    networkId: 1,
    multiple: false,
    xType: "bdg"
  });
  console.log("addu building search total", search?.total, "sample", (search?.results || []).slice(0, 5).map((row) => row.name || row.xName));
} catch (error) {
  console.log("addu search skip", error.message);
}
try {
  const counts = await api("/OspReportsWs/GetAllNetworkCounts", {});
  console.log("live Spatial Object Count", JSON.stringify(counts));
} catch (error) {
  console.log("counts skip", error.message);
}
try {
  const modify = await api("/OspReportsWs/GetObjectModifyReport", {});
  const firstList = Array.isArray(modify) && modify[0]?.amList ? modify[0].amList : [];
  console.log("live Added types", firstList.map((item) => `${item.name}:${item.added}`).join(", "));
} catch (error) {
  console.log("modify skip", error.message);
}

const local = await pool.query(`
  SELECT min(centroid_lat) AS min_lat, max(centroid_lat) AS max_lat,
         min(centroid_lng) AS min_lng, max(centroid_lng) AS max_lng,
         count(*) FILTER (WHERE centroid_lat < 2)::int AS addu_like,
         count(*)::int AS total
  FROM features
`);
console.log("local extent", local.rows[0]);

await repairSouthFeatures();

const adduWgs = { minLng: 73.04, minLat: -0.76, maxLng: 73.28, maxLat: -0.54 };
const [minX, minY] = lngLatToMercator(adduWgs.minLng, adduWgs.minLat);
const [maxX, maxY] = lngLatToMercator(adduWgs.maxLng, adduWgs.maxLat);
const adduBbox = [Math.min(minX, maxX), Math.min(minY, maxY), Math.max(minX, maxX), Math.max(minY, maxY)];
console.log("addu mercator bbox", adduBbox);

const layers = ["bdg", "ap", "cab", "sp", "tp", "planl", "planp", "pole", "sla", "db", "pln"];
const geometries = {};
for (const layer of layers) {
  try {
    geometries[layer] = await collectLayer(layer, adduBbox);
  } catch (error) {
    console.log(`${layer} skipped: ${error.message}`);
    geometries[layer] = [];
  }
}
fs.writeFileSync(path.join(dataDir, "addu-geometries.json"), JSON.stringify(geometries));
const summary = Object.fromEntries(Object.entries(geometries).map(([key, rows]) => [key, rows.length]));
console.log("addu harvest", summary);

const networkId = (await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1")).rows[0]?.id;
if (!networkId) throw new Error("No local network");
const result = await upsertFeatures(networkId, geometries);
console.log("upsert", result);
await expandBoundary(networkId);
const after = await pool.query("SELECT x_type, count(*)::int AS n FROM features GROUP BY x_type ORDER BY n DESC");
console.log("features now", after.rows);
await pool.end();
