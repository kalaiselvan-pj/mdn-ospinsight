import path from "path";
import { fileURLToPath } from "url";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import { pool, ensureSchema, ensureAccess, seedUser, seedAdmin, seedNetwork, logAction } from "./db.js";
import { ACTIONS, ROLES, TABS, allRoles, allowed, defaultPermissions, roleLabel, sanitizePermissions, setExtraRoles } from "./access.js";
import { geometryBounds, styleFor, DEFAULT_STYLES } from "../scripts/geo.js";
import { importData } from "../scripts/import-data.js";
import { applySpliceConnections, connectionsFromDiagram, mapOspTypes } from "./osp-reports.js";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: "8mb" }));

const TYPE_LABELS = {
  bdg: "Building",
  cab: "Cable",
  ap: "Access Point",
  sp: "Splice Point",
  tp: "Termination Point",
  planl: "Plan Line",
  planp: "Plan Point",
  pole: "Pole",
  sla: "Slack Loop",
  db: "Duct Bank",
  pln: "Aerial Strand",
  doc: "Document"
};

async function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET || "medianet-ospinsight");
    const result = await pool.query(
      "SELECT id, username, display_name, email, role, active, permissions FROM users WHERE id = $1",
      [payload.id]
    );
    const user = result.rows[0];
    if (!user) {
      res.status(401).json({ error: "Please sign in" });
      return;
    }
    if (!user.active) {
      res.status(401).json({ error: INACTIVE_MESSAGE });
      return;
    }
    req.user = publicUser(user);
    next();
  } catch {
    res.status(401).json({ error: "Please sign in" });
  }
}

const INACTIVE_MESSAGE = "Your account is inactive. The administrator has deactivated your account. Please contact your administrator.";

function permit(tab, action) {
  return (req, res, next) => {
    if (allowed(req.user, tab, action)) {
      next();
      return;
    }
    res.status(403).json({ error: "You do not have permission for this action" });
  };
}

function requireAdmin(req, res, next) {
  if (req.user && req.user.role === "admin") {
    next();
    return;
  }
  res.status(403).json({ error: "You do not have permission for this action" });
}

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email || "",
    role: row.role,
    roleLabel: roleLabel(row.role),
    active: row.active,
    permissions: row.permissions || {}
  };
}

function spliceStyle(xType, style) {
  if (xType !== "sp") return style;
  return { ...(style || {}), kind: "point", fill: "#FFFF00", stroke: "#000000", weight: 1 };
}

function featureRow(row, includeGeometry) {
  return {
    id: row.id,
    networkId: row.network_id,
    xType: row.x_type,
    typeLabel: TYPE_LABELS[row.x_type] || row.x_type,
    sourceId: row.source_id,
    name: row.name,
    geometry: includeGeometry ? row.geometry : { type: "Point", coordinates: [row.centroid_lng, row.centroid_lat] },
    properties: includeGeometry ? row.properties : { name: row.name },
    style: spliceStyle(row.x_type, row.style),
    centroid: { lng: row.centroid_lng, lat: row.centroid_lat },
    simplified: !includeGeometry
  };
}

const LINK_FIELD_TO_TYPE = {
  buildingid: "bdg",
  access_pointid: "ap",
  enclosureid: "sp",
  fibermngrid: "tp",
  cableid: "cab",
  poleid: "pole",
  planlineid: "planl",
  planpointid: "planp"
};

const XTABLE_TO_TYPE = {
  building: "bdg",
  access_point: "ap",
  accesspoint: "ap",
  enclosure: "sp",
  splice: "sp",
  splice_point: "sp",
  cable: "cab",
  pole: "pole",
  fibermngr: "tp",
  term_point: "tp",
  termination: "tp"
};

const REVERSE_LINKS = {
  bdg: "buildingid",
  ap: "access_pointid",
  cab: "cableid",
  sp: "enclosureid",
  tp: "fibermngrid",
  pole: "poleid"
};

function relatedSummary(row, role) {
  return {
    id: row.id,
    xType: row.x_type,
    typeLabel: TYPE_LABELS[row.x_type] || row.x_type,
    sourceId: row.source_id,
    name: row.name,
    style: row.style,
    centroid: { lng: row.centroid_lng, lat: row.centroid_lat },
    role
  };
}

async function loadRelated(row) {
  const related = [];
  const seen = new Set([row.id]);
  const add = (item, role) => {
    if (!item || seen.has(item.id)) return;
    seen.add(item.id);
    related.push(relatedSummary(item, role));
  };
  const props = row.properties && typeof row.properties === "object" ? row.properties : {};

  for (const [field, xType] of Object.entries(LINK_FIELD_TO_TYPE)) {
    const sourceId = Number(props[field]);
    if (!Number.isFinite(sourceId) || sourceId <= 0) continue;
    if (xType === row.x_type && sourceId === row.source_id) continue;
    const found = await pool.query(
      "SELECT id, x_type, source_id, name, style, centroid_lng, centroid_lat FROM features WHERE network_id = $1 AND x_type = $2 AND source_id = $3 LIMIT 1",
      [row.network_id, xType, sourceId]
    );
    if (found.rowCount) add(found.rows[0], field);
  }

  const tableType = XTABLE_TO_TYPE[String(props.x_table || "").toLowerCase().replace(/\s+/g, "_")];
  const tableId = Number(props.x_id);
  if (tableType && Number.isFinite(tableId) && tableId > 0) {
    const found = await pool.query(
      "SELECT id, x_type, source_id, name, style, centroid_lng, centroid_lat FROM features WHERE network_id = $1 AND x_type = $2 AND source_id = $3 LIMIT 1",
      [row.network_id, tableType, tableId]
    );
    if (found.rowCount) add(found.rows[0], "location");
  }

  const reverseField = REVERSE_LINKS[row.x_type];
  if (reverseField && row.source_id) {
    const found = await pool.query(
      `SELECT id, x_type, source_id, name, style, centroid_lng, centroid_lat
       FROM features
       WHERE network_id = $1 AND id <> $2 AND (properties->>$3) = $4
       ORDER BY x_type, name
       LIMIT 40`,
      [row.network_id, row.id, reverseField, String(row.source_id)]
    );
    for (const item of found.rows) add(item, reverseField);
  }

  const pad = 0.00008;
  const nearby = await pool.query(
    `SELECT id, x_type, source_id, name, style, centroid_lng, centroid_lat
     FROM features
     WHERE network_id = $1 AND id <> $2
       AND max_lng >= $3 AND min_lng <= $4 AND max_lat >= $5 AND min_lat <= $6
     ORDER BY x_type, name
     LIMIT 24`,
    [
      row.network_id,
      row.id,
      Number(row.min_lng) - pad,
      Number(row.max_lng) + pad,
      Number(row.min_lat) - pad,
      Number(row.max_lat) + pad
    ]
  );
  for (const item of nearby.rows) add(item, "nearby");
  return related;
}

function pointInRing(lng, lat, ring) {
  if (!ring || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
  }
  return inside;
}

function geometryContains(geometry, lng, lat) {
  if (!geometry) return false;
  if (geometry.type === "Polygon") return pointInRing(lng, lat, geometry.coordinates?.[0]);
  if (geometry.type === "MultiPolygon") {
    return (geometry.coordinates || []).some((polygon) => pointInRing(lng, lat, polygon[0]));
  }
  return false;
}

function lineDistanceMeters(geometry, lng, lat) {
  const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates || [];
  let best = Infinity;
  const cos = Math.cos(lat * Math.PI / 180);
  const px = lng * 111320 * cos;
  const py = lat * 110540;
  for (const line of lines) {
    if (!Array.isArray(line)) continue;
    for (let i = 1; i < line.length; i += 1) {
      const ax = line[i - 1][0] * 111320 * cos;
      const ay = line[i - 1][1] * 110540;
      const bx = line[i][0] * 111320 * cos;
      const by = line[i][1] * 110540;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      let t = ((px - ax) * dx + (py - ay) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
    }
  }
  return best;
}

function pointDistanceMeters(lng1, lat1, lng2, lat2) {
  const cos = Math.cos(lat1 * Math.PI / 180);
  return Math.hypot((lng1 - lng2) * 111320 * cos, (lat1 - lat2) * 110540);
}

function polygonAreaMeters(geometry, lat) {
  if (!geometry) return Infinity;
  const rings = geometry.type === "Polygon"
    ? [geometry.coordinates?.[0]]
    : (geometry.coordinates || []).map((polygon) => polygon[0]);
  const cos = Math.cos(lat * Math.PI / 180);
  let best = Infinity;
  for (const ring of rings) {
    if (!ring || ring.length < 3) continue;
    let sum = 0;
    for (let i = 0; i < ring.length - 1; i += 1) {
      const x1 = ring[i][0] * 111320 * cos;
      const y1 = ring[i][1] * 110540;
      const x2 = ring[i + 1][0] * 111320 * cos;
      const y2 = ring[i + 1][1] * 110540;
      sum += x1 * y2 - x2 * y1;
    }
    best = Math.min(best, Math.abs(sum) / 2);
  }
  return best;
}

function featureDistance(row, lng, lat) {
  const geometry = row.geometry;
  if (geometry?.type === "Polygon" || geometry?.type === "MultiPolygon") {
    return geometryContains(geometry, lng, lat) ? 0 : Infinity;
  }
  if (geometry?.type === "LineString" || geometry?.type === "MultiLineString") return lineDistanceMeters(geometry, lng, lat);
  if (geometry?.type === "Point") return pointDistanceMeters(lng, lat, geometry.coordinates[0], geometry.coordinates[1]);
  if (row.centroid_lng == null) return Infinity;
  return pointDistanceMeters(lng, lat, row.centroid_lng, row.centroid_lat);
}

function featuresUnderCursor(rows, lng, lat, meters) {
  const measured = rows.map((row) => ({ row, dist: featureDistance(row, lng, lat) }));
  const symbols = measured
    .filter((item) => item.dist === 0 && ["sp", "ap", "tp"].includes(item.row.x_type))
    .map((item) => ({ ...item, area: polygonAreaMeters(item.row.geometry, lat) }))
    .filter((item) => item.area <= 40);
  if (symbols.length) {
    const order = { sp: 0, tp: 1, ap: 2 };
    symbols.sort((a, b) => a.area - b.area || (order[a.row.x_type] ?? 9) - (order[b.row.x_type] ?? 9));
    const smallest = symbols[0].area;
    const tied = symbols.filter((item) => item.area <= Math.max(smallest * 1.25, smallest + 0.5));
    tied.sort((a, b) => (order[a.row.x_type] ?? 9) - (order[b.row.x_type] ?? 9));
    return [tied[0].row];
  }
  const lines = measured.filter((item) => {
    const type = item.row.geometry?.type;
    return (type === "LineString" || type === "MultiLineString") && item.dist <= meters;
  });
  if (lines.length) {
    const nearest = Math.min(...lines.map((item) => item.dist));
    const slack = Math.min(meters * 0.35, 0.45);
    return lines.filter((item) => item.dist <= nearest + slack).sort((a, b) => a.dist - b.dist).map((item) => item.row);
  }
  const areas = measured.filter((item) => item.dist === 0 && (item.row.geometry?.type === "Polygon" || item.row.geometry?.type === "MultiPolygon"));
  if (areas.length) {
    areas.sort((a, b) => polygonAreaMeters(a.row.geometry, lat) - polygonAreaMeters(b.row.geometry, lat));
    return [areas[0].row];
  }
  const points = measured.filter((item) => item.dist <= meters).sort((a, b) => a.dist - b.dist);
  return points.length ? [points[0].row] : [];
}

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

app.post("/api/login", async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  const result = await pool.query(
    "SELECT id, username, display_name, email, role, active, permissions, password_hash FROM users WHERE username = $1",
    [username]
  );
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    res.status(401).json({ error: "Login or password is incorrect" });
    return;
  }
  if (!user.active) {
    res.status(401).json({ error: INACTIVE_MESSAGE });
    return;
  }
  const token = jwt.sign(
    { id: user.id, username: user.username, displayName: user.display_name },
    process.env.JWT_SECRET || "medianet-ospinsight",
    { expiresIn: "12h" }
  );
  await logAction(user.username, "login");
  res.json({ token, user: publicUser(user) });
});

app.get("/api/bootstrap", auth, async (req, res) => {
  const [networks, defs, catalog, counts, settings, bookmarks] = await Promise.all([
    pool.query("SELECT id, name, designation, version, boundary FROM networks ORDER BY id"),
    pool.query("SELECT x_type, fieldname, caption, fieldorder, visible, required FROM field_defs ORDER BY x_type, fieldorder, caption"),
    pool.query("SELECT id, network_id, category, object_type, name, properties FROM catalog_items ORDER BY object_type, name"),
    pool.query("SELECT network_id, x_type, count(*)::int AS count FROM features GROUP BY network_id, x_type"),
    pool.query("SELECT key, value FROM app_settings"),
    pool.query("SELECT id, network_id, name, lng, lat, zoom FROM bookmarks ORDER BY name")
  ]);
  res.json({
    googleMapsKey: process.env.GOOGLE_MAPS_API_KEY || "",
    user: req.user,
    typeLabels: TYPE_LABELS,
    defaultStyles: DEFAULT_STYLES,
    networks: networks.rows,
    fieldDefs: defs.rows,
    catalog: catalog.rows,
    counts: counts.rows,
    settings: Object.fromEntries(settings.rows.map((row) => [row.key, row.value])),
    bookmarks: bookmarks.rows
  });
});

app.get("/api/reports", auth, permit("reports", "view"), async (_req, res) => {
  try {
    const [byNetwork, byType] = await Promise.all([
      pool.query(`
        SELECT n.name, count(f.id)::int AS count
        FROM networks n
        LEFT JOIN features f ON f.network_id = n.id
        GROUP BY n.name
        ORDER BY n.name
      `),
      pool.query(`
        SELECT x_type,
          count(*)::int AS added,
          count(*) FILTER (WHERE updated_at > created_at + interval '1 second')::int AS modified,
          count(*)::int AS total
        FROM features
        GROUP BY x_type
      `)
    ]);
    res.json({
      source: "local",
      networks: byNetwork.rows,
      types: mapOspTypes(byType.rows)
    });
  } catch (error) {
    console.error("reports", error.message);
    res.status(500).json({ error: "Could not load the report" });
  }
});

app.get("/api/features", auth, permit("network", "view"), async (req, res) => {
  const networkId = Number(req.query.networkId);
  const west = Number(req.query.west);
  const south = Number(req.query.south);
  const east = Number(req.query.east);
  const north = Number(req.query.north);
  const zoom = Number(req.query.zoom || 12);
  const types = String(req.query.types || "").split(",").map((item) => item.trim()).filter(Boolean);
  if (![networkId, west, south, east, north].every(Number.isFinite)) {
    res.status(400).json({ error: "networkId and map bounds are required" });
    return;
  }
  const params = [networkId, west, east, south, north];
  let typeSql = "";
  if (types.length) {
    params.push(types);
    typeSql = ` AND x_type = ANY($${params.length})`;
  }
  const boundsSql = `network_id = $1 AND max_lng >= $2 AND min_lng <= $3 AND max_lat >= $4 AND min_lat <= $5`;
  const count = await pool.query(`SELECT count(*)::int AS count FROM features WHERE ${boundsSql}${typeSql}`, params);
  if (req.query.countOnly === "1" || zoom < 16) {
    res.json({ mode: "overview", total: count.rows[0].count, features: [] });
    return;
  }
  const result = await pool.query(
    `SELECT id, network_id, x_type, source_id, name, geometry, style, centroid_lng, centroid_lat, span_id, cable_id, locate_id, designation
     FROM (
       SELECT id, network_id, x_type, source_id, name, geometry, style, centroid_lng, centroid_lat,
              CASE WHEN properties->>'spanid' ~ '^[0-9]+$' THEN (properties->>'spanid')::int END AS span_id,
              CASE WHEN properties->>'cableid' ~ '^[0-9]+$' THEN (properties->>'cableid')::int END AS cable_id,
              COALESCE(properties->>'locateid', '') AS locate_id,
              CASE WHEN x_type = 'tp' THEN COALESCE(properties->>'designation', '') ELSE '' END AS designation,
              row_number() OVER (PARTITION BY x_type ORDER BY id) AS rn
       FROM features
       WHERE ${boundsSql}${typeSql}
     ) ranked
     WHERE rn <= CASE x_type
       WHEN 'cab' THEN 4000
       WHEN 'planl' THEN 4000
       WHEN 'db' THEN 4000
       WHEN 'pln' THEN 4000
       ELSE 2500
     END
     ORDER BY id`,
    params
  );
  const spanIds = [...new Set(result.rows.map((row) => row.span_id).filter((id) => Number.isFinite(id)))];
  const locateBySpan = new Map();
  const commentBySpan = new Map();
  if (spanIds.length) {
    const located = await pool.query(
      "SELECT span_id, properties->>'locateid' AS locateid, properties->>'comments' AS comments FROM span_details WHERE span_id = ANY($1::int[])",
      [spanIds]
    );
    for (const row of located.rows) {
      locateBySpan.set(row.span_id, row.locateid || "");
      commentBySpan.set(row.span_id, row.comments || "");
    }
  }
  res.json({
    mode: "shapes",
    total: count.rows[0].count,
    features: result.rows.map((row) => ({
      id: row.id,
      networkId: row.network_id,
      xType: row.x_type,
      typeLabel: TYPE_LABELS[row.x_type] || row.x_type,
      sourceId: row.source_id,
      name: row.name,
      geometry: row.geometry,
      style: spliceStyle(row.x_type, row.style),
      centroid: { lng: row.centroid_lng, lat: row.centroid_lat },
      spanId: Number.isFinite(row.span_id) ? row.span_id : null,
      cableId: Number.isFinite(row.cable_id) ? row.cable_id : row.x_type === "cab" ? row.source_id : null,
      locateId: locateBySpan.get(row.span_id) || row.locate_id || "",
      ...(row.x_type === "cab" ? { comments: commentBySpan.get(row.span_id) || "" } : {}),
      ...(row.x_type === "tp" ? { designation: row.designation || "" } : {})
    }))
  });
});

app.get("/api/identify", auth, permit("network", "view"), async (req, res) => {
  const networkId = Number(req.query.networkId);
  const lng = Number(req.query.lng);
  const lat = Number(req.query.lat);
  const requested = Number(req.query.threshold);
  const meters = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 4) : 1.5;
  const pad = Math.max(meters / 110540, 0.00003);
  if (![networkId, lng, lat].every(Number.isFinite)) {
    res.status(400).json({ error: "networkId, lng and lat are required" });
    return;
  }
  const result = await pool.query(
    `SELECT id, network_id, x_type, source_id, name, style, properties, geometry,
            centroid_lng, centroid_lat, min_lng, min_lat, max_lng, max_lat
     FROM features
     WHERE network_id = $1
       AND max_lng >= $2 AND min_lng <= $3 AND max_lat >= $4 AND min_lat <= $5
     ORDER BY id
     LIMIT 120`,
    [networkId, lng - pad, lng + pad, lat - pad, lat + pad]
  );
  const chosen = featuresUnderCursor(result.rows, lng, lat, meters);
  const hits = chosen.map((row) => {
    const props = row.properties && typeof row.properties === "object" ? row.properties : {};
    const spanId = Number(props.spanid);
    const cableId = Number(props.cableid);
    return {
      id: row.id,
      networkId: row.network_id,
      xType: row.x_type,
      typeLabel: TYPE_LABELS[row.x_type] || row.x_type,
      sourceId: row.source_id,
      name: row.name,
      style: row.style,
      centroid: { lng: row.centroid_lng, lat: row.centroid_lat },
      spanId: Number.isFinite(spanId) && spanId > 0 ? spanId : null,
      cableId: Number.isFinite(cableId) && cableId > 0 ? cableId : row.x_type === "cab" ? row.source_id : null,
      locateId: props.locateid || ""
    };
  });
  const spanIds = [...new Set(hits.map((hit) => hit.spanId).filter((id) => Number.isFinite(id)))];
  if (spanIds.length) {
    const located = await pool.query(
      "SELECT span_id, properties->>'locateid' AS locateid FROM span_details WHERE span_id = ANY($1::int[])",
      [spanIds]
    );
    const locateBySpan = new Map(located.rows.map((row) => [row.span_id, row.locateid || ""]));
    for (const hit of hits) {
      if (hit.spanId && locateBySpan.has(hit.spanId)) hit.locateId = locateBySpan.get(hit.spanId);
    }
  }
  res.json(hits);
});

app.get("/api/features/:id", auth, permit("network", "view"), async (req, res) => {
  const result = await pool.query("SELECT * FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!result.rowCount) {
    res.status(404).json({ error: "Feature not found" });
    return;
  }
  const row = result.rows[0];
  const payload = featureRow(row, true);
  payload.related = await loadRelated(row);
  res.json(payload);
});

function fiberInRange(connection, side, num) {
  if (connection[`${side}Kind`] !== "span") return false;
  const from = Number(connection[`${side}From`]);
  const to = Number(connection[`${side}To`]);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return false;
  return num >= Math.min(from, to) && num <= Math.max(from, to);
}

app.get("/api/features/:id/cable-detail", auth, permit("network", "view"), async (req, res) => {
  const result = await pool.query("SELECT * FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!result.rowCount) {
    res.status(404).json({ error: "Feature not found" });
    return;
  }
  const row = result.rows[0];
  const props = row.properties && typeof row.properties === "object" ? row.properties : {};
  const spanId = Number(props.spanid);
  const cableId = Number(props.cableid) || row.source_id;
  const spanResult = Number.isFinite(spanId)
    ? await pool.query("SELECT properties, length_detail FROM span_details WHERE span_id = $1", [spanId])
    : { rows: [] };
  const span = spanResult.rows[0]?.properties || null;
  const length = spanResult.rows[0]?.length_detail || { spanUnits: "", rows: [] };
  const strandResult = Number.isFinite(spanId)
    ? await pool.query("SELECT strand_id, num, properties FROM strands WHERE span_id = $1 ORDER BY num, strand_id", [spanId])
    : { rows: [] };
  const typeId = span?.spantypeid ?? props.spantypeid;
  const typeResult = typeId
    ? await pool.query(
      "SELECT name FROM catalog_items WHERE category = 'osp_lookup' AND object_type = 'spantypeid' AND (properties->>'value' = $1 OR properties->>'xId' = $1) LIMIT 1",
      [String(typeId)]
    )
    : { rows: [] };
  const lengthRows = Array.isArray(length.rows) ? length.rows : [];
  const endpoints = [];
  for (const item of lengthRows) {
    const xType = item.xType === "cab" ? "cab" : item.xType;
    if (!xType || !item.xId) continue;
    const found = await pool.query(
      "SELECT id, x_type, source_id, name FROM features WHERE network_id = $1 AND x_type = $2 AND source_id = $3 LIMIT 1",
      [row.network_id, xType, Number(item.xId)]
    );
    endpoints.push({
      xType,
      xId: item.xId,
      xName: item.xName,
      featureId: found.rows[0]?.id || null,
      name: found.rows[0]?.name || item.xName || "",
      ord: item.ord,
      lengthIn: item.lengthIn,
      lengthOut: item.lengthOut,
      totalLength: item.totalLength,
      updatetime: item.updatetime
    });
  }
  const spliceRows = Number.isFinite(spanId)
    ? await pool.query(
      `SELECT f.id, f.name, f.source_id, c
       FROM splice_diagrams d
       JOIN features f ON f.id = d.feature_id
       CROSS JOIN jsonb_array_elements(COALESCE(d.diagram->'connections', '[]'::jsonb)) c
       WHERE f.network_id = $1
         AND (
           (c->>'aKind' = 'span' AND c->>'aSpan' = $2)
           OR (c->>'bKind' = 'span' AND c->>'bSpan' = $2)
         )`,
      [row.network_id, String(spanId)]
    )
    : { rows: [] };
  const lookupRows = await pool.query(
    `SELECT object_type, name, properties->>'value' AS value
     FROM catalog_items
     WHERE category = 'osp_lookup' AND object_type = ANY($1::text[])
     ORDER BY object_type, CASE WHEN properties->>'sort' ~ '^[0-9]+$' THEN (properties->>'sort')::int ELSE 999999 END, name`,
    [["spantypeid", "units", "owner", "workorderid", "installcompany", "stage"]]
  );
  const lookups = {};
  lookupRows.rows.forEach((item) => {
    if (!lookups[item.object_type]) lookups[item.object_type] = [];
    lookups[item.object_type].push({ value: item.value ?? "", name: item.name || "" });
  });
  const strands = strandResult.rows.map((strand) => {
    const num = Number(strand.num);
    const splices = [];
    for (const link of spliceRows.rows) {
      const connection = link.c || {};
      const side = fiberInRange(connection, "a", num) ? "a" : fiberInRange(connection, "b", num) ? "b" : "";
      if (!side) continue;
      const other = side === "a" ? "b" : "a";
      splices.push({
        spliceId: link.id,
        spliceName: link.name,
        spliceSourceId: link.source_id,
        tray: connection.tray || "",
        spliceType: connection.type || "",
        otherKind: connection[`${other}Kind`] || "",
        otherSpan: connection[`${other}Span`] || "",
        otherFrom: connection[`${other}From`],
        otherTo: connection[`${other}To`],
        from: connection[`${side}From`],
        to: connection[`${side}To`]
      });
    }
    return { strandId: strand.strand_id, num: strand.num, ...strand.properties, splices };
  });
  res.json({
    featureId: row.id,
    name: row.name,
    cableId,
    spanId: Number.isFinite(spanId) ? spanId : null,
    locateId: span?.locateid || "",
    spanTypeId: typeId || null,
    spanTypeName: typeResult.rows[0]?.name || "",
    cable: {
      cableId,
      location: props.locationxobject || props.location || "",
      spanId: Number.isFinite(spanId) ? spanId : null,
      spanTypeId: props.spantypeid || null,
      rfiAccess: props.rfiaccess || "",
      comments: props.comments || "",
      placement: props.placement || "",
      createUser: props.createuser || "",
      createTime: props.createtime || "",
      updateUser: props.updateuser || "",
      updateTime: props.updatetime || ""
    },
    span,
    units: length.spanUnits || span?.units || "",
    endpoints,
    strands,
    lookups
  });
});

const TERM_CONNECTORS = ["unk", "SC/APC", "LC/APC"];
const TERM_STATUSES = ["Used", "Available", "Dead"];
const TERM_PRIORITIES = ["high", "medium", "low", "unk"];

async function terminationEditorPayload(row) {
  const props = row.properties && typeof row.properties === "object" ? row.properties : {};
  const sourceId = String(row.source_id);
  const spanResult = await pool.query(
    `SELECT DISTINCT sd.span_id
     FROM span_details sd
     CROSS JOIN LATERAL jsonb_array_elements(COALESCE(sd.length_detail->'rows', '[]'::jsonb)) elem
     WHERE elem->>'xType' = 'tp' AND elem->>'xId' = $1
     ORDER BY sd.span_id`,
    [sourceId]
  );
  const spanIds = spanResult.rows.map((item) => Number(item.span_id));
  const strandResult = spanIds.length
    ? await pool.query(
      "SELECT strand_id, span_id, num FROM strands WHERE span_id = ANY($1::int[]) ORDER BY span_id, num, strand_id",
      [spanIds]
    )
    : { rows: [] };
  const spliced = new Set();
  if (spanIds.length) {
    const links = await pool.query(
      `SELECT c
       FROM splice_diagrams d
       JOIN features f ON f.id = d.feature_id
       CROSS JOIN LATERAL jsonb_array_elements(COALESCE(d.diagram->'connections', '[]'::jsonb)) c
       WHERE f.network_id = $1
         AND (
           (c->>'aKind' = 'span' AND c->>'aSpan' = ANY($2::text[]))
           OR (c->>'bKind' = 'span' AND c->>'bSpan' = ANY($2::text[]))
         )`,
      [row.network_id, spanIds.map(String)]
    );
    for (const link of links.rows) {
      const connection = link.c || {};
      for (const side of ["a", "b"]) {
        if (connection[`${side}Kind`] !== "span") continue;
        const spanId = Number(connection[`${side}Span`]);
        const from = Number(connection[`${side}From`]);
        const to = Number(connection[`${side}To`]);
        if (!spanIds.includes(spanId) || !Number.isFinite(from) || !Number.isFinite(to)) continue;
        for (let num = Math.min(from, to); num <= Math.max(from, to); num += 1) spliced.add(`${spanId}:${num}`);
      }
    }
  }
  const terminated = new Set();
  const stored = Array.isArray(props.termAssignments) ? props.termAssignments : [];
  for (const item of stored) {
    for (const id of item.strandIds || []) terminated.add(Number(id));
  }
  const strands = strandResult.rows
    .filter((strand) => !spliced.has(`${Number(strand.span_id)}:${Number(strand.num)}`) && !terminated.has(Number(strand.strand_id)))
    .map((strand) => ({ strandId: Number(strand.strand_id), spanId: Number(strand.span_id), num: Number(strand.num) }));
  const typeId = props.fibermngrtypeid;
  let capacity = 0;
  if (typeId !== undefined && typeId !== null && String(typeId) !== "") {
    const typeResult = await pool.query(
      `SELECT properties->>'capacity' AS capacity
       FROM catalog_items
       WHERE category = 'osp_lookup' AND object_type = 'fibermngrtypeid'
         AND (properties->>'value' = $1 OR properties->>'xId' = $1)
       LIMIT 1`,
      [String(typeId)]
    );
    capacity = Number(typeResult.rows[0]?.capacity) || 0;
  }
  let splicedCount = 0;
  for (const strand of strandResult.rows) {
    if (spliced.has(`${Number(strand.span_id)}:${Number(strand.num)}`)) splicedCount += 1;
  }
  const usedPorts = new Set();
  for (let num = 1; num <= Math.min(splicedCount, capacity); num += 1) usedPorts.add(num);
  for (const item of stored) {
    const from = Number(item.portFrom);
    const to = Number(item.portTo);
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    for (let num = Math.min(from, to); num <= Math.max(from, to); num += 1) usedPorts.add(num);
  }
  const ports = [];
  for (let num = 1; num <= capacity; num += 1) {
    if (!usedPorts.has(num)) ports.push({ id: num, num });
  }
  return {
    id: row.id,
    name: row.name || "",
    sourceId: row.source_id,
    spans: spanIds,
    strands,
    ports,
    connectors: TERM_CONNECTORS,
    statuses: TERM_STATUSES,
    priorities: TERM_PRIORITIES
  };
}

app.get("/api/features/:id/termination-editor", auth, permit("network", "view"), async (req, res) => {
  const result = await pool.query("SELECT * FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!result.rowCount || result.rows[0].x_type !== "tp") {
    res.status(404).json({ error: "Termination not found" });
    return;
  }
  res.json(await terminationEditorPayload(result.rows[0]));
});

app.post("/api/features/:id/termination-editor", auth, (req, res, next) => {
  if (allowed(req.user, "network", "edit") && allowed(req.user, "network", "save")) {
    next();
    return;
  }
  res.status(403).json({ error: "You do not have permission for this action" });
}, async (req, res) => {
  const current = await pool.query("SELECT * FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!current.rowCount || current.rows[0].x_type !== "tp") {
    res.status(404).json({ error: "Termination not found" });
    return;
  }
  const row = current.rows[0];
  const body = req.body || {};
  const editor = await terminationEditorPayload(row);
  const strandFrom = editor.strands.find((item) => item.spanId === Number(body.spanId) && item.strandId === Number(body.strandFromId));
  const strandTo = editor.strands.find((item) => item.spanId === Number(body.spanId) && item.strandId === Number(body.strandToId));
  if (body.strandFromId === "" || body.strandFromId === undefined || body.strandToId === "" || body.strandToId === undefined || !strandFrom || !strandTo) {
    res.status(400).json({ error: "Missing strand selection" });
    return;
  }
  const portFrom = editor.ports.find((item) => item.id === Number(body.portFrom));
  const portTo = editor.ports.find((item) => item.id === Number(body.portTo));
  if (body.portFrom === "" || body.portFrom === undefined || body.portTo === "" || body.portTo === undefined || !portFrom || !portTo) {
    res.status(400).json({ error: "Missing port selection" });
    return;
  }
  if (portTo.id - portFrom.id !== strandTo.strandId - strandFrom.strandId) {
    res.status(400).json({ error: "Range invalid" });
    return;
  }
  const low = Math.min(strandFrom.num, strandTo.num);
  const high = Math.max(strandFrom.num, strandTo.num);
  const strandIds = editor.strands
    .filter((item) => item.spanId === strandFrom.spanId && item.num >= low && item.num <= high)
    .map((item) => item.strandId);
  const props = row.properties && typeof row.properties === "object" ? row.properties : {};
  const assignments = Array.isArray(props.termAssignments) ? props.termAssignments : [];
  const connector = TERM_CONNECTORS.includes(body.connector) ? body.connector : TERM_CONNECTORS[0];
  const status = TERM_STATUSES.includes(body.status) ? body.status : TERM_STATUSES[0];
  const priority = TERM_PRIORITIES.includes(body.priority) ? body.priority : TERM_PRIORITIES[0];
  assignments.push({
    spanId: strandFrom.spanId,
    strandFromId: strandFrom.strandId,
    strandToId: strandTo.strandId,
    strandIds,
    portFrom: portFrom.id,
    portTo: portTo.id,
    group: String(body.group || ""),
    groupFrom: String(body.groupFrom || ""),
    groupTo: String(body.groupTo || ""),
    connector,
    status,
    priority,
    user: String(body.user || ""),
    comments: String(body.comments || "")
  });
  const portRecords = props.portRecords && typeof props.portRecords === "object" && !Array.isArray(props.portRecords) ? { ...props.portRecords } : {};
  for (let offset = 0; offset <= high - low; offset += 1) {
    const portNum = String(portFrom.id + offset);
    const fiberNum = low + offset;
    const group = String(body.group || "");
    portRecords[portNum] = {
      ...(portRecords[portNum] || {}),
      cleared: false,
      grp: group,
      status,
      users: String(body.user || ""),
      priority,
      label: group ? `${group}: ${fiberNum}` : String(portFrom.id + offset),
      comments: String(body.comments || ""),
      termType: connector
    };
  }
  const saved = await pool.query(
    `UPDATE features SET
       properties = jsonb_set(
         jsonb_set(
           jsonb_set(
             jsonb_set(COALESCE(properties, '{}'::jsonb), '{termAssignments}', $2::jsonb, true),
             '{portRecords}', $5::jsonb, true),
           '{updatetime}', to_jsonb($3::text), true),
         '{updateuser}', to_jsonb($4::text), true),
       updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [row.id, JSON.stringify(assignments), localStamp(), req.user.username, JSON.stringify(portRecords)]
  );
  res.json(await terminationEditorPayload(saved.rows[0]));
});

async function terminationEnds(row) {
  const sourceId = String(row.source_id);
  const spanResult = await pool.query(
    `SELECT DISTINCT sd.span_id
     FROM span_details sd
     CROSS JOIN LATERAL jsonb_array_elements(COALESCE(sd.length_detail->'rows', '[]'::jsonb)) elem
     WHERE elem->>'xType' = 'tp' AND elem->>'xId' = $1
     ORDER BY sd.span_id`,
    [sourceId]
  );
  const spanIds = spanResult.rows.map((item) => Number(item.span_id));
  const strandResult = spanIds.length
    ? await pool.query(
      "SELECT strand_id, span_id, num, properties FROM strands WHERE span_id = ANY($1::int[]) ORDER BY span_id, num, strand_id",
      [spanIds]
    )
    : { rows: [] };
  const spliced = new Set();
  if (spanIds.length) {
    const links = await pool.query(
      `SELECT c, f.id AS splice_id, f.name AS splice_name
       FROM splice_diagrams d
       JOIN features f ON f.id = d.feature_id
       CROSS JOIN LATERAL jsonb_array_elements(COALESCE(d.diagram->'connections', '[]'::jsonb)) c
       WHERE f.network_id = $1
         AND (
           (c->>'aKind' = 'span' AND c->>'aSpan' = ANY($2::text[]))
           OR (c->>'bKind' = 'span' AND c->>'bSpan' = ANY($2::text[]))
         )`,
      [row.network_id, spanIds.map(String)]
    );
    for (const link of links.rows) {
      const connection = link.c || {};
      for (const side of ["a", "b"]) {
        if (connection[`${side}Kind`] !== "span") continue;
        const spanId = Number(connection[`${side}Span`]);
        const from = Number(connection[`${side}From`]);
        const to = Number(connection[`${side}To`]);
        if (!spanIds.includes(spanId) || !Number.isFinite(from) || !Number.isFinite(to)) continue;
        for (let num = Math.min(from, to); num <= Math.max(from, to); num += 1) spliced.add(`${spanId}:${num}`);
      }
    }
  }
  return { spanIds, strands: strandResult.rows, spliced };
}

function portRecordValue(record, key) {
  const value = record && record[key];
  return value === undefined || value === null ? "" : String(value);
}

async function portListPayload(row) {
  const props = row.properties && typeof row.properties === "object" ? row.properties : {};
  const ends = await terminationEnds(row);
  const typeId = props.fibermngrtypeid;
  let capacity = 0;
  if (typeId !== undefined && typeId !== null && String(typeId) !== "") {
    const typeResult = await pool.query(
      `SELECT properties->>'capacity' AS capacity
       FROM catalog_items
       WHERE category = 'osp_lookup' AND object_type = 'fibermngrtypeid'
         AND (properties->>'value' = $1 OR properties->>'xId' = $1)
       LIMIT 1`,
      [String(typeId)]
    );
    capacity = Number(typeResult.rows[0]?.capacity) || 0;
  }
  const byPort = new Map();
  let next = 1;
  for (const strand of ends.strands) {
    if (!ends.spliced.has(`${Number(strand.span_id)}:${Number(strand.num)}`)) continue;
    if (next <= capacity) byPort.set(next, strand);
    next += 1;
  }
  const assignments = Array.isArray(props.termAssignments) ? props.termAssignments : [];
  for (const item of assignments) {
    const ids = Array.isArray(item.strandIds) ? item.strandIds : [];
    ids.forEach((id, index) => {
      const strand = ends.strands.find((itemStrand) => Number(itemStrand.strand_id) === Number(id));
      const portNum = Number(item.portFrom) + index;
      if (strand && portNum >= 1 && portNum <= capacity) byPort.set(portNum, strand);
    });
  }
  const stored = props.portRecords && typeof props.portRecords === "object" && !Array.isArray(props.portRecords) ? props.portRecords : {};
  const ports = [];
  for (let num = 1; num <= capacity; num += 1) {
    const record = stored[String(num)] || {};
    const strand = record.cleared ? null : byPort.get(num) || null;
    const strandProps = strand && strand.properties && typeof strand.properties === "object" ? strand.properties : {};
    const parent = strandProps.parentXObject && typeof strandProps.parentXObject === "object" ? strandProps.parentXObject : {};
    const grp = portRecordValue(record, "grp");
    const fiberId = Object.prototype.hasOwnProperty.call(record, "fiberId")
      ? portRecordValue(record, "fiberId")
      : (strand ? Number(strand.num) : "");
    const label = portRecordValue(record, "label") || (strand ? (grp ? `${grp}: ${fiberId}` : "") : String(num));
    ports.push({
      num,
      grp,
      fiberId,
      status: portRecordValue(record, "status"),
      users: portRecordValue(record, "users"),
      priority: portRecordValue(record, "priority"),
      label,
      comments: portRecordValue(record, "comments"),
      termType: portRecordValue(record, "termType"),
      term: strand ? `${Number(strand.span_id)} ( strand ${Number(strand.num)} )` : "",
      patch: portRecordValue(record, "patch"),
      route: portRecordValue(record, "route"),
      spanId: strand ? Number(strand.span_id) : null,
      spanName: parent.xName || "",
      color: strandProps.color || "",
      bundle: strandProps.bundle || "",
      strandId: strand ? Number(strand.strand_id) : null,
      strandNum: strand ? Number(strand.num) : null,
      frequency: portRecordValue(record, "frequency"),
      level: portRecordValue(record, "level"),
      portType: portRecordValue(record, "portType"),
      side: portRecordValue(record, "side"),
      units: portRecordValue(record, "units")
    });
  }
  return { id: row.id, name: row.name || "", sourceId: row.source_id, ports };
}

const PORT_LIST_FIELDS = ["grp", "fiberId", "status", "users", "priority", "label", "comments", "termType", "frequency", "level", "portType", "side", "units"];

app.get("/api/features/:id/port-list", auth, permit("network", "view"), async (req, res) => {
  const result = await pool.query("SELECT * FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!result.rowCount || result.rows[0].x_type !== "tp") {
    res.status(404).json({ error: "Termination not found" });
    return;
  }
  res.json(await portListPayload(result.rows[0]));
});

async function cableSpanInfo(networkId, spanId) {
  const detail = await pool.query("SELECT length_detail FROM span_details WHERE span_id = $1 LIMIT 1", [spanId]);
  const rows = detail.rows[0]?.length_detail?.rows || [];
  const cable = rows.find((item) => item.xType === "cab" && item.totalLength != null);
  const length = cable ? Number(cable.totalLength) : null;
  let path = [];
  if (cable) {
    const geom = await pool.query(
      "SELECT geometry FROM features WHERE network_id = $1 AND x_type = 'cab' AND source_id = $2 LIMIT 1",
      [networkId, Number(cable.xId)]
    );
    if (geom.rows[0]?.geometry?.type === "LineString") path = geom.rows[0].geometry.coordinates;
  }
  return { length: Number.isFinite(length) ? length : null, path, ends: rows.filter((item) => item.xType !== "cab") };
}

function geometryPoint(geometry) {
  if (!geometry) return null;
  if (geometry.type === "Point") return geometry.coordinates;
  const ring = geometry.type === "Polygon" ? geometry.coordinates?.[0] : null;
  if (!ring?.length) return null;
  const sums = ring.reduce((acc, coord) => [acc[0] + Number(coord[0]), acc[1] + Number(coord[1])], [0, 0]);
  return [sums[0] / ring.length, sums[1] / ring.length];
}

function withRouteLoss(legs) {
  const connectorDb = 0.2;
  const spliceDb = 0.6;
  const attenuationDb = 0.5;
  const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
  let total = 0;
  return legs.map((leg, index) => {
    let individual = 0;
    if (index === 0) individual = connectorDb;
    else if (Number.isFinite(leg.length)) individual = leg.length * attenuationDb / 1000;
    else if (String(leg.object).startsWith("Output - ") || leg.object === "Input - Input" || String(leg.object).includes(" : ")) individual = 0;
    else if (leg.spliceId) individual = spliceDb;
    individual = round2(individual);
    if (individual <= 0) return leg;
    total = round2(total + individual);
    return { ...leg, loss: `${individual.toFixed(2)} dB`, cumulative: `${total.toFixed(2)} dB` };
  });
}

function routeLeg(fields) {
  return {
    leg: "",
    object: "",
    parent: "",
    location: "",
    address: "",
    status: "",
    leased: "",
    scale: "1.00",
    mapDistance: "",
    opticalDistance: "",
    loss: "",
    cumulative: "",
    path: [],
    ...fields
  };
}

app.get("/api/features/:id/port-list/:num/route", auth, permit("network", "view"), async (req, res) => {
  const result = await pool.query("SELECT * FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!result.rowCount || result.rows[0].x_type !== "tp") {
    res.status(404).json({ error: "Termination not found" });
    return;
  }
  const row = result.rows[0];
  const list = await portListPayload(row);
  const port = list.ports.find((item) => item.num === Number(req.params.num));
  if (!port) {
    res.status(404).json({ error: "Port not found" });
    return;
  }
  const props = row.properties && typeof row.properties === "object" ? row.properties : {};
  const buildingId = Number(props.buildingid);
  const building = Number.isInteger(buildingId)
    ? await pool.query("SELECT source_id, name, properties, geometry FROM features WHERE x_type = 'bdg' AND source_id = $1 AND network_id = $2 LIMIT 1", [buildingId, row.network_id])
    : { rows: [] };
  const place = building.rows[0] || null;
  const placeProps = place && place.properties && typeof place.properties === "object" ? place.properties : {};
  const addressLine = [placeProps.street, placeProps.city].filter((item) => item !== undefined && item !== null && String(item) !== "").join(", ");
  const addressTail = [placeProps.state, placeProps.addressnotes].filter((item) => item !== undefined && item !== null && String(item) !== "").join("  ");
  const address = [addressLine, addressTail].filter(Boolean).join(", ");
  const point = geometryPoint(row.geometry);
  const legs = [{
    leg: "1 - 1",
    object: port.grp && port.fiberId ? `${port.fiberId} - ${port.grp} : ${port.fiberId}` : (port.label || String(port.num)),
    parent: row.name || "",
    location: place ? place.name || "" : row.name || "",
    address,
    status: port.status,
    leased: "",
    scale: port.term ? "1.00" : "",
    mapDistance: "",
    opticalDistance: "",
    loss: "",
    cumulative: ""
  }];
  let covered = 0;
  const withDistance = (length, path) => {
    if (!Number.isFinite(length)) return { mapDistance: "", opticalDistance: "", path: path || [] };
    covered += length;
    const text = `${length} / ${covered}`;
    return { mapDistance: text, opticalDistance: text, path: path || [], length };
  };
  const strandNum = Number(port.strandNum || port.fiberId);
  if (port.spanId && Number.isFinite(strandNum)) {
    const firstSpan = await cableSpanInfo(row.network_id, port.spanId);
    legs.push(routeLeg({
      leg: "1 - 2",
      object: `${strandNum} - ${port.bundle || ""}/${port.color || ""}`.replace(/\/$/, "").replace(/-\s*\/$/, `- ${port.color || ""}`),
      parent: `${port.spanId}${port.spanName ? ` - ${port.spanName}` : ""}`,
      ...withDistance(firstSpan.length, firstSpan.path)
    }));
    const links = await pool.query(
      `SELECT c, f.id AS splice_id, f.name AS splice_name, COALESCE(d.diagram->'splitters', '[]'::jsonb) AS splitters
       FROM splice_diagrams d
       JOIN features f ON f.id = d.feature_id
       CROSS JOIN LATERAL jsonb_array_elements(COALESCE(d.diagram->'connections', '[]'::jsonb)) c
       WHERE f.network_id = $1
         AND (
           (c->>'aKind' = 'span' AND c->>'aSpan' = $2 AND c->>'aFrom' ~ '^[0-9]+$' AND c->>'aTo' ~ '^[0-9]+$' AND $3::int BETWEEN LEAST((c->>'aFrom')::int, (c->>'aTo')::int) AND GREATEST((c->>'aFrom')::int, (c->>'aTo')::int))
           OR (c->>'bKind' = 'span' AND c->>'bSpan' = $2 AND c->>'bFrom' ~ '^[0-9]+$' AND c->>'bTo' ~ '^[0-9]+$' AND $3::int BETWEEN LEAST((c->>'bFrom')::int, (c->>'bTo')::int) AND GREATEST((c->>'bFrom')::int, (c->>'bTo')::int))
         )`,
      [row.network_id, String(port.spanId), strandNum]
    );
    let legNo = 3;
    for (const link of links.rows) {
      const connection = link.c || {};
      const onA = connection.aKind === "span" && Number(connection.aSpan) === port.spanId;
      const side = onA ? "a" : "b";
      const other = side === "a" ? "b" : "a";
      const from = Number(connection[`${side}From`]);
      const offset = strandNum - from;
      legs.push({
        leg: `1 - ${legNo}`,
        object: link.splice_name || "",
        parent: link.splice_name || "",
        location: place ? place.name || "" : "",
        address,
        status: "",
        leased: "",
        scale: "1.00",
        mapDistance: "",
        opticalDistance: "",
        loss: "",
        cumulative: "",
        spliceId: link.splice_id
      });
      legNo += 1;
      if (connection[`${other}Kind`] === "splitter") {
        const splitterName = String(connection[`${other}Span`] || "");
        const named = (link.splitters || []).find((item) => String(item.name) === splitterName);
        const typed = (link.splitters || []).find((item) => /splitter/i.test(String(item.name || "")) && Number(item.count) === Number(named?.count));
        const short = typed ? String(typed.name).split(" - ")[0] : "";
        const splitterParent = short ? `${short} (${splitterName})` : (named && named.count ? `Splitter ${splitterName} (${named.count})` : `Splitter (${splitterName})`);
        const passSplice = () => routeLeg({
          leg: `1 - ${legNo}`,
          object: link.splice_name || "",
          parent: link.splice_name || "",
          location: place ? place.name || "" : "",
          address,
          spliceId: link.splice_id
        });
        legs.push({
          leg: `1 - ${legNo}`,
          object: `Output - Output ${offset + 1}`,
          parent: splitterParent,
          location: "",
          address: "",
          status: "",
          leased: "",
          scale: "1.00",
          mapDistance: "",
          opticalDistance: "",
          loss: "",
          cumulative: "",
          spliceId: link.splice_id
        });
        legNo += 1;
        const upstream = await pool.query(
          `SELECT c
           FROM splice_diagrams d
           CROSS JOIN LATERAL jsonb_array_elements(COALESCE(d.diagram->'connections', '[]'::jsonb)) c
           WHERE d.feature_id = $1
             AND (
               (c->>'aKind' = 'splitter' AND c->>'aSpan' = $2 AND c->>'bKind' = 'span' AND c->>'bSpan' <> $3)
               OR (c->>'bKind' = 'splitter' AND c->>'bSpan' = $2 AND c->>'aKind' = 'span' AND c->>'aSpan' <> $3)
             )
           LIMIT 1`,
          [link.splice_id, splitterName, String(port.spanId)]
        );
        const next = upstream.rows[0]?.c;
        if (next) {
          legs.push(passSplice());
          legNo += 1;
          legs.push(routeLeg({
            leg: `1 - ${legNo}`,
            object: "Input - Input",
            parent: splitterParent,
            spliceId: link.splice_id
          }));
          legNo += 1;
          legs.push(passSplice());
          legNo += 1;
          const nextSide = next.aKind === "span" ? "a" : "b";
          const nextSpan = Number(next[`${nextSide}Span`]);
          const nextFiber = Number(next[`${nextSide}From`]);
          const measured = await cableSpanInfo(row.network_id, nextSpan);
          const strand = await pool.query(
            "SELECT properties FROM strands WHERE span_id = $1 AND num = $2 LIMIT 1",
            [nextSpan, Number.isFinite(nextFiber) ? nextFiber : 1]
          );
          const strandProps = strand.rows[0]?.properties || {};
          const parent = strandProps.parentXObject || {};
          legs.push(routeLeg({
            leg: `1 - ${legNo}`,
            object: `${nextFiber} - ${strandProps.bundle || ""}/${strandProps.color || ""}`.replace(/\/$/, ""),
            parent: `${nextSpan}${parent.xName ? ` - ${parent.xName}` : ""}`,
            ...withDistance(measured.length, measured.path),
            spliceId: link.splice_id
          }));
          legNo += 1;
          const splice = await pool.query("SELECT source_id FROM features WHERE id = $1", [link.splice_id]);
          const far = (measured.ends || []).find((item) => Number(item.xId) !== Number(splice.rows[0]?.source_id));
          if (far) {
            const farFeature = await pool.query(
              "SELECT name, properties FROM features WHERE network_id = $1 AND source_id = $2 AND x_type = $3 LIMIT 1",
              [row.network_id, Number(far.xId), far.xType || ""]
            );
            const farProps = farFeature.rows[0]?.properties || {};
            const farLine = [farProps.street, farProps.city].filter((item) => item).join(", ");
            const farTail = [farProps.state, farProps.addressnotes].filter((item) => item).join("  ");
            const farAddress = [farLine, farTail].filter(Boolean).join(", ");
            legs.push(routeLeg({
              leg: `1 - ${legNo}`,
              object: `${nextSpan} : ${nextFiber}`,
              parent: farFeature.rows[0]?.name || far.xName || "",
              location: farFeature.rows[0]?.name || far.xName || "",
              address: farAddress
            }));
            legNo += 1;
          }
        }
      } else if (connection[`${other}Kind`] === "span") {
        const farSpan = Number(connection[`${other}Span`]);
        const farFiber = Number(connection[`${other}From`]) + offset;
        legs.push({
          leg: `1 - ${legNo}`,
          object: `${farSpan} : ${farFiber}`,
          parent: "",
          location: "",
          address: "",
          status: "",
          leased: "",
          scale: "1.00",
          mapDistance: "",
          opticalDistance: "",
          loss: "",
          cumulative: "",
          spliceId: link.splice_id
        });
        legNo += 1;
      }
    }
  }
  res.json({
    name: row.name || "",
    port: port.num,
    buildingId: place ? place.source_id : null,
    lng: point ? point[0] : null,
    lat: point ? point[1] : null,
    address,
    savedRoute: port.route || "",
    legs: withRouteLoss(legs)
  });
});

app.post("/api/features/:id/port-list", auth, (req, res, next) => {
  if (allowed(req.user, "network", "edit") && allowed(req.user, "network", "save")) {
    next();
    return;
  }
  res.status(403).json({ error: "You do not have permission for this action" });
}, async (req, res) => {
  const current = await pool.query("SELECT * FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!current.rowCount || current.rows[0].x_type !== "tp") {
    res.status(404).json({ error: "Termination not found" });
    return;
  }
  const row = current.rows[0];
  const props = row.properties && typeof row.properties === "object" ? row.properties : {};
  const records = props.portRecords && typeof props.portRecords === "object" && !Array.isArray(props.portRecords) ? { ...props.portRecords } : {};
  const body = req.body || {};
  const nums = [...new Set((Array.isArray(body.nums) ? body.nums : []).map(Number).filter((num) => Number.isInteger(num) && num > 0))];
  if (!nums.length) {
    res.status(400).json({ error: "Select a port first" });
    return;
  }
  const fields = body.fields && typeof body.fields === "object" ? body.fields : {};
  if (body.action === "save-route") {
    const route = await (async () => {
      const listed = await portListPayload(row);
      const port = listed.ports.find((item) => item.num === nums[0]);
      return { port: nums[0], name: String(body.name || `port : ${nums[0]}`), label: port ? port.label : String(nums[0]) };
    })();
    const savedRoutes = props.savedRoutes && typeof props.savedRoutes === "object" && !Array.isArray(props.savedRoutes) ? { ...props.savedRoutes } : {};
    savedRoutes[String(nums[0])] = route;
    const saved = await pool.query(
      `UPDATE features SET
         properties = jsonb_set(
           jsonb_set(
             jsonb_set(COALESCE(properties, '{}'::jsonb), '{savedRoutes}', $2::jsonb, true),
             '{updatetime}', to_jsonb($3::text), true),
           '{updateuser}', to_jsonb($4::text), true),
         updated_at = now()
       WHERE id = $1
       RETURNING properties->'savedRoutes' AS routes`,
      [row.id, JSON.stringify(savedRoutes), localStamp(), req.user.username]
    );
    res.json({ saved: saved.rows[0].routes[String(nums[0])] });
    return;
  }
  if (body.action === "clear") {
    for (const num of nums) records[String(num)] = { cleared: true };
  } else if (body.action === "propagate") {
    const source = records[String(nums[0])] || {};
    const keys = (Array.isArray(body.keys) ? body.keys : []).filter((key) => ["status", "users", "priority"].includes(key));
    const list = await portListPayload(row);
    const selected = list.ports.find((item) => item.num === nums[0]);
    const peers = list.ports.filter((item) => item.num !== nums[0] && item.spanId && selected && item.spanId !== selected.spanId);
    const targets = peers.length ? peers.map((item) => item.num) : list.ports.filter((item) => item.num !== nums[0] && item.term).map((item) => item.num);
    for (const num of targets) {
      const next = { ...(records[String(num)] || {}), cleared: false };
      for (const key of keys) next[key] = source[key] || (selected && selected[key]) || "";
      records[String(num)] = next;
    }
  } else {
    for (const num of nums) {
      const next = { ...(records[String(num)] || {}), cleared: false };
      for (const key of PORT_LIST_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(fields, key)) next[key] = String(fields[key] ?? "");
      }
      records[String(num)] = next;
    }
  }
  const saved = await pool.query(
    `UPDATE features SET
       properties = jsonb_set(
         jsonb_set(
           jsonb_set(COALESCE(properties, '{}'::jsonb), '{portRecords}', $2::jsonb, true),
           '{updatetime}', to_jsonb($3::text), true),
         '{updateuser}', to_jsonb($4::text), true),
       updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [row.id, JSON.stringify(records), localStamp(), req.user.username]
  );
  res.json(await portListPayload(saved.rows[0]));
});

const CABLE_CORE_COLOR = {
  "2C": "#F1C232",
  "4C": "#800000",
  "6C": "#FF00FF",
  "8C": "#008000",
  "12C": "#0B5394",
  "24C": "#E69138",
  "48C": "#FF0000",
  "96C": "#0000FF",
  "144C": "#00FF00"
};

function cableCoreColor(comments) {
  const text = String(comments || "").trim();
  if (!text) return "";
  const exact = text.match(/^(\d+)\s*C$/i);
  const keys = [];
  const add = (value) => {
    const key = `${value}C`;
    if (CABLE_CORE_COLOR[key] && !keys.includes(key)) keys.push(key);
  };
  if (exact) add(exact[1]);
  else {
    const found = text.matchAll(/(\d+)\s*C\b/gi);
    for (const match of found) add(match[1]);
  }
  return keys.length === 1 ? CABLE_CORE_COLOR[keys[0]] : "";
}

const SPAN_ATTRIBUTE_FIELDS = [
  "user1", "spantypeid", "length", "units", "owner", "medium", "designated",
  "workorderid", "installcompany", "stage", "installdate", "comments", "installcomments",
  "locateid"
];

app.put("/api/features/:id/span-attributes", auth, (req, res, next) => {
  if (allowed(req.user, "network", "edit") && allowed(req.user, "network", "save")) {
    next();
    return;
  }
  res.status(403).json({ error: "You do not have permission for this action" });
}, async (req, res) => {
  const feature = await pool.query("SELECT id, properties FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!feature.rowCount) {
    res.status(404).json({ error: "Feature not found" });
    return;
  }
  const spanId = Number(feature.rows[0].properties?.spanid);
  if (!Number.isFinite(spanId)) {
    res.status(404).json({ error: "This cable has no span" });
    return;
  }
  const current = await pool.query("SELECT properties FROM span_details WHERE span_id = $1", [spanId]);
  if (!current.rowCount) {
    res.status(404).json({ error: "Span attributes were not found" });
    return;
  }
  const incoming = req.body?.fields && typeof req.body.fields === "object" ? req.body.fields : {};
  const keys = Object.keys(incoming).filter((key) => SPAN_ATTRIBUTE_FIELDS.includes(key));
  if (!keys.length) {
    res.status(400).json({ error: "No attribute was changed" });
    return;
  }
  const catalog = await pool.query(
    `SELECT object_type, name, properties->>'value' AS value
     FROM catalog_items
     WHERE category = 'osp_lookup' AND object_type = ANY($1::text[])`,
    [["spantypeid", "units", "owner", "workorderid", "installcompany", "stage"]]
  );
  const allowedValue = (objectType, value) => catalog.rows.some((row) => row.object_type === objectType && String(row.value ?? "") === String(value ?? ""));
  const sizes = new Set();
  catalog.rows.forEach((row) => {
    if (row.object_type !== "spantypeid") return;
    const match = String(row.name || "").match(/(\d+)\s*C/i);
    if (match) sizes.add(`${match[1]}C`);
  });
  const stored = { ...(current.rows[0].properties || {}) };
  const next = { ...stored };
  for (const key of keys) {
    const value = incoming[key];
    if (key === "spantypeid") {
      if (value === "" || value == null) next.spantypeid = null;
      else if (!allowedValue("spantypeid", value)) {
        res.status(400).json({ error: "That span type is not in the stored list" });
        return;
      } else next.spantypeid = Number(value);
    } else if (key === "length") {
      if (value === "" || value == null) next.length = null;
      else if (!Number.isFinite(Number(value))) {
        res.status(400).json({ error: "Length must be a number" });
        return;
      } else next.length = Number(value);
    } else if (key === "user1") {
      const size = value == null ? "" : String(value);
      if (size && size !== String(stored.user1 || "") && !sizes.has(size)) {
        res.status(400).json({ error: "That cable size is not in the stored list" });
        return;
      }
      next.user1 = size || null;
    } else if (key === "units") {
      const text = value == null ? "" : String(value);
      const currentValue = stored.units == null ? "" : String(stored.units);
      if (text && text !== currentValue && text !== "ft" && text !== "m" && !allowedValue("units", text)) {
        res.status(400).json({ error: "That value is not in the stored list" });
        return;
      }
      next.units = text || null;
    } else if (["owner", "workorderid", "installcompany", "stage"].includes(key)) {
      const text = value == null ? "" : String(value);
      const currentValue = stored[key] == null ? "" : String(stored[key]);
      if (text && text !== currentValue && !allowedValue(key, text)) {
        res.status(400).json({ error: "That value is not in the stored list" });
        return;
      }
      next[key] = text || null;
    } else {
      next[key] = value === "" || value == null ? null : String(value);
    }
  }
  const now = new Date();
  const pad = (part) => String(part).padStart(2, "0");
  next.updatetime = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  next.updateuser = req.user.username;
  await pool.query(
    "UPDATE span_details SET properties = $2::jsonb, fetched_at = now() WHERE span_id = $1",
    [spanId, JSON.stringify(next)]
  );
  if (keys.includes("comments")) {
    const color = cableCoreColor(next.comments);
    if (color) {
      await pool.query(
        `UPDATE features
         SET style = jsonb_set(COALESCE(style, '{"kind":"line","stroke":"#008000","weight":2}'::jsonb), '{stroke}', to_jsonb($2::text), true)
         WHERE id = $1 AND x_type = 'cab'`,
        [feature.rows[0].id, color]
      );
    } else {
      await pool.query(
        `UPDATE features
         SET style = jsonb_set(style, '{stroke}', to_jsonb('#008000'::text), true)
         WHERE id = $1 AND x_type = 'cab'
           AND upper(style->>'stroke') = ANY($2::text[])
           AND upper(style->>'stroke') <> '#008000'`,
        [feature.rows[0].id, Object.values(CABLE_CORE_COLOR).map((item) => item.toUpperCase())]
      );
    }
  }
  if (keys.includes("locateid")) {
    await pool.query(
      "UPDATE features SET properties = jsonb_set(COALESCE(properties, '{}'::jsonb), '{locateid}', to_jsonb($2::text), true) WHERE id = $1",
      [feature.rows[0].id, next.locateid || ""]
    );
  }
  if (keys.includes("spantypeid")) {
    await pool.query(
      "UPDATE features SET properties = jsonb_set(properties, '{spantypeid}', $2::jsonb, true), updated_at = now() WHERE id = $1",
      [feature.rows[0].id, JSON.stringify(next.spantypeid)]
    );
  }
  await logAction(req.user.username, "update", { spanId, fields: keys });
  res.json({ span: next });
});

const FIBER_COLORS = [
  { name: "Blue", hex: "#0072C6" },
  { name: "Orange", hex: "#FF8C00" },
  { name: "Green", hex: "#228B22" },
  { name: "Brown", hex: "#8B4513" },
  { name: "Slate", hex: "#708090" },
  { name: "White", hex: "#F4F4F4" },
  { name: "Red", hex: "#DC143C" },
  { name: "Black", hex: "#111111" },
  { name: "Yellow", hex: "#FFD000" },
  { name: "Violet", hex: "#7B1FA2" },
  { name: "Rose", hex: "#FF69B4" },
  { name: "Aqua", hex: "#00CED1" }
];

function fiberCount(properties = {}, name = "") {
  const text = [
    properties.typesize, properties.typ, properties.spanid, properties.ea1, name
  ].map((value) => String(value || "")).join(" ");
  const match = text.match(/(\d+)\s*C\b/i) || text.match(/\b(6|8|12|24|36|48|72|96|144|288)\b/);
  return match ? Number(match[1]) : 12;
}

function fiberList(count) {
  return Array.from({ length: count }, (_, index) => {
    const color = FIBER_COLORS[index % FIBER_COLORS.length];
    return { no: index + 1, color: color.name, hex: color.hex, tube: Math.floor(index / 12) + 1 };
  });
}

async function cablesForSplice(row) {
  const cableIds = [];
  const seen = new Set();
  const addIds = (rows) => {
    for (const item of rows) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      cableIds.push(item.id);
    }
  };
  if (row.source_id) {
    const field = row.x_type === "ap" ? "access_pointid" : row.x_type === "bdg" ? "buildingid" : row.x_type === "sp" ? "enclosureid" : "access_pointid";
    const byLink = await pool.query(
      `SELECT id FROM features
       WHERE network_id = $1 AND x_type = 'cab' AND (properties->>$2) = $3
       ORDER BY name LIMIT 20`,
      [row.network_id, field, String(row.source_id)]
    );
    addIds(byLink.rows);
  }
  const related = await loadRelated(row);
  addIds(related.filter((item) => item.xType === "cab"));
  const pad = row.x_type === "ap" || row.x_type === "tp" ? 0.00045 : 0.00012;
  const nearby = await pool.query(
    `SELECT id FROM features
     WHERE network_id = $1 AND x_type = 'cab' AND id <> $2
       AND max_lng >= $3 AND min_lng <= $4 AND max_lat >= $5 AND min_lat <= $6
     ORDER BY name LIMIT 12`,
    [row.network_id, row.id, Number(row.min_lng) - pad, Number(row.max_lng) + pad, Number(row.min_lat) - pad, Number(row.max_lat) + pad]
  );
  addIds(nearby.rows);
  if (!cableIds.length) return [];
  const cables = await pool.query(
    `SELECT id, source_id, name, x_type, properties, style, geometry, centroid_lng, centroid_lat
     FROM features WHERE id = ANY($1::int[]) ORDER BY source_id, name`,
    [cableIds]
  );
  const touched = await spansTouchingSplice(row.source_id);
  const center = { lat: Number(row.centroid_lat), lng: Number(row.centroid_lng) };
  return cables.rows.map((cable) => {
    const count = fiberCount(cable.properties, cable.name);
    const spanId = String(cable.properties?.spanid || "");
    return {
      id: cable.id,
      sourceId: cable.source_id,
      name: cable.name,
      typeLabel: "Cable",
      style: cable.style,
      properties: cable.properties,
      fiberCount: count,
      fibers: fiberList(count),
      centroid: { lng: cable.centroid_lng, lat: cable.centroid_lat },
      connected: touched.has(spanId) || cableReaches(cable.geometry, center, 4)
    };
  });
}

function lineEnds(geometry) {
  const line = geometry?.type === "LineString" ? geometry.coordinates : geometry?.type === "MultiLineString" ? geometry.coordinates?.[0] : null;
  if (!line || line.length < 2) return [];
  return [line[0], line[line.length - 1]];
}

function cableReaches(geometry, center, meters) {
  if (!Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return false;
  return lineEnds(geometry).some((end) => {
    const lat = Number(end[1]);
    const lng = Number(end[0]);
    const cos = Math.cos(center.lat * Math.PI / 180);
    const dx = (lng - center.lng) * 111320 * cos;
    const dy = (lat - center.lat) * 110540;
    return Math.hypot(dx, dy) <= meters;
  });
}

async function spansTouchingSplice(sourceId) {
  if (!sourceId) return new Set();
  const result = await pool.query(
    `SELECT span_id FROM span_details
     WHERE EXISTS (
       SELECT 1 FROM jsonb_array_elements(COALESCE(length_detail->'rows', '[]'::jsonb)) endpoint
       WHERE endpoint->>'xType' = 'sp' AND endpoint->>'xId' = $1
     )`,
    [String(sourceId)]
  );
  return new Set(result.rows.map((item) => String(item.span_id)));
}

async function spliceDiagramOwner(row) {
  if (row.x_type !== "cab" || !row.source_id) return { owner: row, focusSpan: null };
  const span = String(row.source_id);
  const found = await pool.query(
    `SELECT d.feature_id,
            (SELECT count(*)::int FROM jsonb_array_elements(COALESCE(d.diagram->'connections', '[]'::jsonb)) c
             WHERE c->>'aSpan' = $1 OR c->>'bSpan' = $1) AS hits
     FROM splice_diagrams d
     WHERE EXISTS (
       SELECT 1 FROM jsonb_array_elements(COALESCE(d.diagram->'cards', '[]'::jsonb)) card
       WHERE card->>'name' = $1
     )
     ORDER BY hits DESC, d.feature_id
     LIMIT 1`,
    [span]
  );
  if (!found.rowCount) return { owner: row, focusSpan: span };
  const owner = await pool.query("SELECT * FROM features WHERE id = $1", [found.rows[0].feature_id]);
  return { owner: owner.rows[0] || row, focusSpan: span };
}

async function nextSplitterDeviceId(client) {
  await client.query("SELECT pg_advisory_xact_lock(81439)");
  const result = await client.query(
    `SELECT COALESCE(MAX(splitter_id), 0) AS max_id FROM (
       SELECT (properties->>'splitterId')::int AS splitter_id
       FROM catalog_items
       WHERE category = 'splitter'
         AND (properties->>'splitterId') ~ '^[0-9]+$'
       UNION ALL
       SELECT CASE
         WHEN card->>'name' ~ '^[0-9]+$' THEN (card->>'name')::int
         WHEN card->>'name' ~ '\\([0-9]+\\)$' THEN substring(card->>'name' from '\\(([0-9]+)\\)$')::int
       END
       FROM splice_diagrams d
       CROSS JOIN LATERAL jsonb_array_elements(COALESCE(d.diagram->'cards', '[]'::jsonb)) card
       WHERE card->>'kind' = 'splitter'
     ) ids`
  );
  return Number(result.rows[0].max_id) + 1;
}

async function catalogSplitterCards(opened, enclosure) {
  const ids = [opened?.id, enclosure?.id].filter((id) => id != null).map(String);
  const sources = [opened?.source_id, enclosure?.source_id].filter((id) => id != null && id !== "").map(String);
  const saved = await pool.query(
    `SELECT id, name, properties FROM catalog_items
     WHERE category = 'splitter'
       AND object_type = 'PON Splitter'
       AND (
         (properties->>'spliceId') = ANY($1::text[])
         OR (properties->>'enclosureId') = ANY($1::text[])
         OR (properties->>'enclosureid') = ANY($2::text[])
       )`,
    [ids.length ? ids : [""], sources.length ? sources : [""]]
  );
  return saved.rows.map((item) => {
    const ratio = String(item.name || "").match(/1\s*x\s*(\d+)/i);
    const count = Number(item.properties?.capacity) || (ratio ? Number(ratio[1]) + 1 : 0);
    const splitterId = item.properties?.splitterId || item.id;
    return {
      kind: "splitter",
      name: String(splitterId),
      locateId: "null",
      seq: "null",
      count,
      ports: []
    };
  }).filter((card) => card.name && card.count > 0);
}

function mergeSplitterCards(cards, extras) {
  const list = (Array.isArray(cards) ? cards : []).map((card) => ({ ...card, name: String(card.name) }));
  for (const extra of extras) {
    if (!list.some((card) => card.name === extra.name)) list.push(extra);
  }
  return list;
}

app.get("/api/features/:id/splice-key", auth, permit("network", "view"), async (req, res) => {
  const result = await pool.query("SELECT * FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!result.rowCount) {
    res.status(404).json({ error: "Feature not found" });
    return;
  }
  const opened = result.rows[0];
  const located = await spliceDiagramOwner(opened);
  const ctx = await enclosureContext(located.owner);
  const row = ctx.enclosure;
  const [cables, pairs, files, notes] = await Promise.all([
    cablesForSplice(row),
    pool.query("SELECT * FROM splice_pairs WHERE splice_id = ANY($1::int[]) ORDER BY id", [[row.id, opened.id]]),
    pool.query("SELECT * FROM object_files WHERE feature_id = ANY($1::int[]) ORDER BY created_at DESC", [[row.id, opened.id]]),
    pool.query("SELECT * FROM field_notes WHERE feature_id = ANY($1::int[]) ORDER BY created_at DESC", [[row.id, opened.id]])
  ]);
  const mapped = pairs.rows.map((pair) => ({
    id: pair.id,
    aCableId: pair.a_cable_id,
    aFiber: pair.a_fiber,
    bCableId: pair.b_cable_id,
    bFiber: pair.b_fiber,
    kind: pair.kind
  }));
  const related = await loadRelated(row);
  let header = spliceHeader(ctx);
  let splitters = [];
  let spans = [];
  let cards = null;
  let links = [];
  let connections = [];
  let saved = null;
  if (ctx.enclosure?.id) {
    const stored = await pool.query("SELECT diagram FROM splice_diagrams WHERE feature_id = $1", [ctx.enclosure.id]);
    saved = stored.rows[0]?.diagram || null;
    if (saved) {
      header = saved.header || header;
      splitters = saved.splitters || [];
      spans = saved.spans || [];
      cards = saved.cards || [];
      links = saved.links || [];
      connections = connectionsFromDiagram(saved);
    }
  }
  const configured = await catalogSplitterCards(opened, ctx.enclosure);
  cards = mergeSplitterCards(cards || [], configured);
  splitters = cards.filter((card) => card.kind === "splitter");
  res.json({
    splice: { ...featureRow(opened, true), related },
    cables,
    pairs: mapped,
    files: files.rows,
    notes: notes.rows,
    header,
    splitters,
    spans,
    cards,
    links,
    connections,
    focusSpan: located.focusSpan
  });
});

async function enclosureContext(row) {
  let enclosure = row;
  let access = row.x_type === "ap" ? row : null;
  let building = row.x_type === "bdg" ? row : null;
  const props = row.properties || {};
  if (row.x_type === "ap") {
    const splice = await pool.query(
      `SELECT * FROM features
       WHERE network_id = $1 AND x_type = 'sp'
         AND (name = $2 OR (properties->>'access_pointid') = $3)
       ORDER BY CASE WHEN name = $2 THEN 0 ELSE 1 END
       LIMIT 1`,
      [row.network_id, row.name, String(row.source_id)]
    );
    if (splice.rowCount) enclosure = splice.rows[0];
  } else if (row.x_type === "sp") {
    const apId = Number(props.access_pointid);
    if (Number.isFinite(apId) && apId > 0) {
      const ap = await pool.query(
        `SELECT * FROM features WHERE network_id = $1 AND x_type = 'ap' AND source_id = $2 LIMIT 1`,
        [row.network_id, apId]
      );
      if (ap.rowCount) access = ap.rows[0];
    }
  }
  const locId = Number(
    (building || {}).source_id
    || props.buildingid
    || (access || {}).properties?.buildingid
    || (enclosure.properties || {}).buildingid
    || (enclosure.properties || {}).x_id
    || props.x_id
  );
  if (!building && Number.isFinite(locId) && locId > 0) {
    const found = await pool.query(
      `SELECT * FROM features WHERE network_id = $1 AND x_type = 'bdg' AND source_id = $2 LIMIT 1`,
      [row.network_id, locId]
    );
    if (found.rowCount) building = found.rows[0];
  }
  return { opened: row, enclosure, access, building };
}

function addressOf(row) {
  const props = (row && row.properties) || {};
  return {
    street: props.street || "",
    city: props.city || "",
    state: props.state || "",
    addressNotes: props.addressnotes || "none"
  };
}

function spliceHeader(ctx) {
  const row = ctx.opened;
  const props = row.properties || {};
  const loc = addressOf(ctx.building) ;
  const fromAp = addressOf(ctx.access);
  const self = addressOf(row);
  const street = loc.street || fromAp.street || self.street;
  const city = loc.city || fromAp.city || self.city;
  const state = loc.state || fromAp.state || self.state;
  const notes = loc.addressNotes !== "none" ? loc.addressNotes : (fromAp.addressNotes || self.addressNotes || "none");
  return {
    name: row.name,
    location: [street, city, state].map((part) => String(part || "").trim()).filter(Boolean).join(", ") || "none",
    addressNotes: notes || "none",
    manufacturer: props.installcompany || (ctx.access && ctx.access.properties?.installcompany) || "Sun telecom",
    partNumber: props.partnumber || "none",
    comments: props.splicecomments || ""
  };
}

function splitterCard(name, ratio = 4) {
  const outputs = Number(ratio) || 4;
  return {
    name,
    locateId: "null",
    seq: "null",
    count: outputs + 1,
    ports: [`2-${outputs + 1}`, "1-1"]
  };
}

function parseSplitterNames(text) {
  const names = [];
  const add = (name) => {
    const value = String(name || "").trim().toUpperCase();
    if (value && !names.includes(value)) names.push(value);
  };
  const after = String(text || "").split(/splitter\s*:?-?/i)[1] || "";
  const source = after || text || "";
  for (const line of String(source).split(/\n/)) {
    const match = line.trim().match(/^([0-9]*WSP[0-9A-Z]+|R\d{2,3})\b/i);
    if (match) add(match[1]);
  }
  if (!names.length) {
    for (const match of String(text || "").matchAll(/\b([0-9]*WSP[0-9A-Z]+|R\d{2,3})\b/gi)) add(match[1]);
  }
  const way = String(text || "").match(/(\d+)\s*(?:way|x)\s*splitter(?:\s*x\s*(\d+))?/i);
  if (!names.length && way) {
    const copies = Math.min(4, Number(way[2] || 1));
    const ratio = Number(way[1]) || 4;
    return Array.from({ length: copies }, (_, index) => splitterCard(`R${String(index + 1).padStart(2, "0")}`, ratio === 4 || ratio === 8 || ratio === 16 ? ratio : 4));
  }
  return names.slice(0, 8).map((name) => splitterCard(name, /8WSP|^R/i.test(name) ? 8 : 4));
}

async function loadSplitters(ctx, notes) {
  const rows = [ctx.opened, ctx.enclosure, ctx.access, ctx.building].filter(Boolean);
  const texts = [];
  for (const item of rows) {
    const props = item.properties || {};
    texts.push(props.comments, props.splicecomments, props.enclosurecomments);
  }
  for (const note of notes || []) texts.push(note.title, note.body);
  const linked = await pool.query(
    `SELECT properties, name FROM features
     WHERE network_id = $1 AND x_type IN ('sp', 'ap', 'tp')
       AND (
         name = $2
         OR (properties->>'access_pointid') = $3
         OR (properties->>'enclosureid') = $4
       )
     LIMIT 40`,
    [
      ctx.enclosure.network_id,
      ctx.opened.name,
      String((ctx.access || ctx.opened).source_id || ""),
      String((ctx.enclosure.properties || {}).enclosureid || ctx.enclosure.source_id || "")
    ]
  );
  for (const item of linked.rows) {
    texts.push(item.properties?.comments, item.properties?.splicecomments);
  }
  const saved = await pool.query(
    `SELECT name, properties FROM catalog_items
     WHERE category = 'splitter'
       AND (
         (properties->>'spliceId') IN ($1, $2)
         OR (properties->>'enclosureid') IN ($3, $4)
       )`,
    [
      String(ctx.opened.id),
      String(ctx.enclosure.id),
      String(ctx.opened.source_id || ""),
      String(ctx.enclosure.source_id || "")
    ]
  );
  if (saved.rowCount) {
    return saved.rows.map((item, index) => splitterCard(item.name || `R${String(index + 1).padStart(2, "0")}`, 4));
  }
  const parsed = parseSplitterNames(texts.filter(Boolean).join("\n"));
  if (parsed.length) return parsed;
  const label = `${ctx.opened.name || ""} ${ctx.opened.x_type} ${(ctx.access || ctx.opened).properties?.typ || ""}`;
  if (!/fdc|enclosure|cabinet|sp|ap/i.test(label)) return [];
  return [splitterCard("R01", 4), splitterCard("R02", 4)];
}

app.put("/api/features/:id/splice-key", auth, permit("network", "save"), async (req, res) => {
  const opened = await pool.query("SELECT * FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!opened.rowCount) {
    res.status(404).json({ error: "Feature not found" });
    return;
  }
  const located = await spliceDiagramOwner(opened.rows[0]);
  const ctx = await enclosureContext(located.owner);
  const spliceId = ctx.enclosure.id;
  if (Array.isArray(req.body.removeSplitters) && req.body.removeSplitters.length && !Array.isArray(req.body.connections)) {
    const drop = new Set(req.body.removeSplitters.map((name) => String(name)));
    const stored = await pool.query("SELECT diagram FROM splice_diagrams WHERE feature_id = $1", [spliceId]);
    const diagram = stored.rows[0]?.diagram;
    if (diagram) {
      const keep = (card) => card && !drop.has(String(card.name));
      diagram.cards = (diagram.cards || []).filter(keep);
      diagram.splitters = (diagram.splitters || []).filter(keep);
      await pool.query(
        "UPDATE splice_diagrams SET diagram = $2::jsonb, fetched_at = now() WHERE feature_id = $1",
        [spliceId, JSON.stringify(diagram)]
      );
    }
    res.json({ ok: true });
    return;
  }
  if (Array.isArray(req.body.connections)) {
    const stored = await pool.query("SELECT diagram FROM splice_diagrams WHERE feature_id = $1", [spliceId]);
    const configured = await catalogSplitterCards(opened.rows[0], ctx.enclosure);
    const base = stored.rows[0]?.diagram || { header: spliceHeader(ctx), cards: [] };
    base.cards = mergeSplitterCards(base.cards, configured);
    const diagram = applySpliceConnections(base, req.body.connections);
    await pool.query(
      `INSERT INTO splice_diagrams (feature_id, x_type, source_id, diagram)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (feature_id) DO UPDATE SET diagram = EXCLUDED.diagram, fetched_at = now()`,
      [spliceId, ctx.enclosure.x_type, ctx.enclosure.source_id, JSON.stringify(diagram)]
    );
    await logAction(req.user.username, "splice-key", { id: spliceId, connections: diagram.connections.length });
    res.json({ ok: true, count: diagram.connections.length });
    return;
  }
  const pairs = Array.isArray(req.body.pairs) ? req.body.pairs : [];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM splice_pairs WHERE splice_id = $1", [spliceId]);
    for (const pair of pairs) {
      await client.query(
        `INSERT INTO splice_pairs (splice_id, a_cable_id, a_fiber, b_cable_id, b_fiber, kind)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [spliceId, Number(pair.aCableId), Number(pair.aFiber), Number(pair.bCableId), Number(pair.bFiber), pair.kind || "splice"]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await logAction(req.user.username, "splice-key", { id: spliceId, pairs: pairs.length });
  res.json({ ok: true, count: pairs.length });
});

app.get("/api/features/:id/files", auth, permit("network", "view"), async (req, res) => {
  const result = await pool.query("SELECT * FROM object_files WHERE feature_id = $1 ORDER BY created_at DESC", [Number(req.params.id)]);
  res.json(result.rows);
});

app.post("/api/features/:id/files", auth, permit("network", "create"), async (req, res) => {
  const result = await pool.query(
    `INSERT INTO object_files (feature_id, name, note, created_by) VALUES ($1,$2,$3,$4) RETURNING *`,
    [Number(req.params.id), req.body.name || "File", req.body.note || "", req.user.username]
  );
  res.json(result.rows[0]);
});

app.post("/api/work-orders", auth, permit("network", "create"), async (req, res) => {
  const result = await pool.query(
    `INSERT INTO work_orders (feature_id, title, created_by) VALUES ($1,$2,$3) RETURNING *`,
    [Number(req.body.featureId), req.body.title || "Work order", req.user.username]
  );
  if (req.body.featureId) {
    const feature = await pool.query("SELECT properties FROM features WHERE id = $1", [Number(req.body.featureId)]);
    if (feature.rowCount) {
      const properties = { ...(feature.rows[0].properties || {}), workorderid: result.rows[0].id };
      await pool.query("UPDATE features SET properties = $2::jsonb WHERE id = $1", [Number(req.body.featureId), JSON.stringify(properties)]);
    }
  }
  res.json(result.rows[0]);
});

app.get("/api/search", auth, permit("network", "view"), async (req, res) => {
  const networkId = Number(req.query.networkId);
  const q = String(req.query.q || "").trim();
  if (!q) {
    res.json([]);
    return;
  }
  const result = await pool.query(
    `SELECT id, x_type, source_id, name, centroid_lng, centroid_lat
     FROM features
     WHERE network_id = $1 AND (name ILIKE $2 OR source_id::text = $3)
     ORDER BY name
     LIMIT 25`,
    [networkId, `%${q}%`, q]
  );
  res.json(result.rows.map((row) => ({
    id: row.id,
    xType: row.x_type,
    typeLabel: TYPE_LABELS[row.x_type] || row.x_type,
    sourceId: row.source_id,
    name: row.name,
    centroid: { lng: row.centroid_lng, lat: row.centroid_lat }
  })));
});

function cleanFeature(body) {
  const geometry = body.geometry;
  const bounds = geometryBounds(geometry);
  if (!bounds) return null;
  const xType = String(body.xType || "");
  const properties = body.properties && typeof body.properties === "object" ? body.properties : {};
  const name = String(body.name || properties.name || "").trim();
  if (name) properties.name = name;
  const style = body.style && body.style.stroke ? body.style : styleFor(xType, properties);
  return { xType, name, geometry, properties, style, bounds };
}

const OBJECT_NUMBERS = {
  bdg: { field: "buildingid", prefix: "BDG-", pad: 0 },
  sp: { field: "enclosureid", prefix: "SP-", pad: 5 },
  tp: { field: "fibermngrid", prefix: "TP-", pad: 0 },
  ap: { field: "access_pointid", prefix: "AP-", pad: 0 },
  pole: { field: "poleid", prefix: "POLE-", pad: 0 },
  sla: { field: "slackid", prefix: "SLA-", pad: 0 },
  planl: { field: "planlineid", prefix: "PLANL-", pad: 0 },
  planp: { field: "planpointid", prefix: "PLANP-", pad: 0 },
  db: { field: "ductbankid", prefix: "DB-", pad: 0 },
  pln: { field: "strandid", prefix: "PLN-", pad: 0 },
  doc: { field: "docid", prefix: "DOC-", pad: 0 },
  cab: { field: "cableid", prefix: "", pad: 0 }
};

function localStamp(date = new Date()) {
  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function numberedName(xType, id, spanId) {
  if (xType === "cab") return `${spanId} ( segment ${id} )`;
  const spec = OBJECT_NUMBERS[xType];
  if (!spec) return `${xType}-${id}`;
  const text = spec.pad ? String(id).padStart(spec.pad, "0") : String(id);
  return `${spec.prefix}${text}`;
}

async function nextNumber(client, networkId, xType) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`feature:${networkId}:${xType}`]);
  const spec = OBJECT_NUMBERS[xType] || { field: "", prefix: "", pad: 0 };
  const source = await client.query(
    "SELECT COALESCE(MAX(source_id), 0)::int AS n FROM features WHERE network_id = $1 AND x_type = $2",
    [networkId, xType]
  );
  let next = Number(source.rows[0].n) + 1;
  if (spec.field) {
    const stored = await client.query(
      `SELECT COALESCE(MAX((properties->>$3)::int), 0)::int AS n
       FROM features
       WHERE network_id = $1 AND x_type = $2 AND properties->>$3 ~ '^[0-9]+$'`,
      [networkId, xType, spec.field]
    );
    next = Math.max(next, Number(stored.rows[0].n) + 1);
  }
  if (spec.prefix) {
    const named = await client.query(
      `SELECT COALESCE(MAX((substring(name from $3))::int), 0)::int AS n
       FROM features
       WHERE network_id = $1 AND x_type = $2 AND substring(name from $3) ~ '^[0-9]+$'`,
      [networkId, xType, `${spec.prefix}([0-9]+)$`]
    );
    next = Math.max(next, Number(named.rows[0].n) + 1);
  }
  return next;
}

async function nextSpanId(client, networkId) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`span:${networkId}`]);
  const result = await client.query(
    `SELECT COALESCE(MAX(span_id), 0)::int AS n FROM (
       SELECT (properties->>'spanid')::int AS span_id
       FROM features
       WHERE network_id = $1 AND x_type = 'cab' AND properties->>'spanid' ~ '^[0-9]+$'
       UNION ALL
       SELECT span_id FROM span_details
     ) ids`,
    [networkId]
  );
  return Number(result.rows[0].n) + 1;
}

app.post("/api/features", auth, permit("network", "create"), async (req, res) => {
  const cleaned = cleanFeature(req.body);
  if (!cleaned) {
    res.status(400).json({ error: "A valid geometry is required" });
    return;
  }
  const networkId = Number(req.body.networkId);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const sourceId = await nextNumber(client, networkId, cleaned.xType);
    const spec = OBJECT_NUMBERS[cleaned.xType];
    const stamp = localStamp();
    cleaned.properties[spec?.field || "sourceid"] = sourceId;
    if (cleaned.xType === "cab") {
      const spanId = await nextSpanId(client, networkId);
      cleaned.properties.spanid = spanId;
      cleaned.properties.cableid = sourceId;
      cleaned.properties.x_table = cleaned.properties.x_table || "span";
      cleaned.properties.x_id = cleaned.properties.x_id || spanId;
      cleaned.name = numberedName("cab", sourceId, spanId);
    } else if (!cleaned.name) {
      cleaned.name = numberedName(cleaned.xType, sourceId);
    }
    cleaned.properties.name = cleaned.name;
    if (cleaned.properties.gpslatitude == null) cleaned.properties.gpslatitude = cleaned.bounds.centroidLat;
    if (cleaned.properties.gpslongitude == null) cleaned.properties.gpslongitude = cleaned.bounds.centroidLng;
    cleaned.properties.createtime = cleaned.properties.createtime || stamp;
    cleaned.properties.createuser = cleaned.properties.createuser || req.user.username;
    cleaned.properties.updatetime = stamp;
    cleaned.properties.updateuser = req.user.username;
    const result = await client.query(
      `INSERT INTO features (
        network_id, x_type, source_id, name, geometry, properties, style,
        min_lng, min_lat, max_lng, max_lat, centroid_lng, centroid_lat
      ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13)
      RETURNING *`,
      [
        networkId, cleaned.xType, sourceId, cleaned.name,
        JSON.stringify(cleaned.geometry), JSON.stringify(cleaned.properties), JSON.stringify(cleaned.style),
        cleaned.bounds.minLng, cleaned.bounds.minLat, cleaned.bounds.maxLng, cleaned.bounds.maxLat,
        cleaned.bounds.centroidLng, cleaned.bounds.centroidLat
      ]
    );
    if (cleaned.xType === "cab") {
      await client.query(
        `INSERT INTO span_details (span_id, properties, fetched_at)
         VALUES ($1, $2::jsonb, now())
         ON CONFLICT (span_id) DO NOTHING`,
        [cleaned.properties.spanid, JSON.stringify({
          spanid: cleaned.properties.spanid,
          locateid: "",
          length: null,
          units: "m",
          spantypeid: null,
          owner: null,
          comments: "12C",
          user1: null,
          createtime: stamp,
          createuser: req.user.username,
          updatetime: stamp,
          updateuser: req.user.username
        })]
      );
    }
    await client.query("COMMIT");
    await logAction(req.user.username, "create", { id: result.rows[0].id, xType: cleaned.xType, name: cleaned.name, sourceId });
    res.json(featureRow(result.rows[0], true));
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505") {
      res.status(409).json({ error: "That object number was just used. Draw it again." });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
});

app.put("/api/features/:id", auth, (req, res, next) => {
  if (allowed(req.user, "network", "edit") && allowed(req.user, "network", "save")) {
    next();
    return;
  }
  res.status(403).json({ error: "You do not have permission for this action" });
}, async (req, res) => {
  const current = await pool.query("SELECT * FROM features WHERE id = $1", [Number(req.params.id)]);
  if (!current.rowCount) {
    res.status(404).json({ error: "Feature not found" });
    return;
  }
  const existing = current.rows[0];
  const incoming = req.body.properties && typeof req.body.properties === "object" ? req.body.properties : {};
  incoming.updatetime = localStamp();
  incoming.updateuser = req.user.username;
  const cleaned = cleanFeature({
    xType: req.body.xType || existing.x_type,
    name: req.body.name || existing.name,
    geometry: req.body.geometry || existing.geometry,
    properties: req.body.properties || existing.properties,
    style: req.body.style || existing.style
  });
  const result = await pool.query(
    `UPDATE features SET
      name = $2, geometry = $3::jsonb, properties = $4::jsonb, style = $5::jsonb,
      min_lng = $6, min_lat = $7, max_lng = $8, max_lat = $9,
      centroid_lng = $10, centroid_lat = $11, updated_at = now()
     WHERE id = $1 RETURNING *`,
    [
      existing.id, cleaned.name, JSON.stringify(cleaned.geometry), JSON.stringify(cleaned.properties),
      JSON.stringify(cleaned.style), cleaned.bounds.minLng, cleaned.bounds.minLat, cleaned.bounds.maxLng,
      cleaned.bounds.maxLat, cleaned.bounds.centroidLng, cleaned.bounds.centroidLat
    ]
  );
  await logAction(req.user.username, "update", { id: existing.id, name: cleaned.name });
  res.json(featureRow(result.rows[0], true));
});

app.delete("/api/features/:id", auth, permit("network", "delete"), async (req, res) => {
  const result = await pool.query("DELETE FROM features WHERE id = $1 RETURNING id, name, x_type", [Number(req.params.id)]);
  if (!result.rowCount) {
    res.status(404).json({ error: "Feature not found" });
    return;
  }
  await logAction(req.user.username, "delete", result.rows[0]);
  res.json({ ok: true });
});

app.get("/api/notes", auth, permit("notes", "view"), async (req, res) => {
  const result = await pool.query(
    `SELECT n.*, f.name AS feature_name, f.x_type
     FROM field_notes n LEFT JOIN features f ON f.id = n.feature_id
     WHERE n.network_id = $1 ORDER BY n.created_at DESC LIMIT 200`,
    [Number(req.query.networkId)]
  );
  res.json(result.rows);
});

app.post("/api/notes", auth, permit("notes", "create"), async (req, res) => {
  const result = await pool.query(
    `INSERT INTO field_notes (network_id, feature_id, title, body, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [Number(req.body.networkId), req.body.featureId || null, req.body.title || "Field note", req.body.body || "", req.user.username]
  );
  await logAction(req.user.username, "field-note", { id: result.rows[0].id });
  res.json(result.rows[0]);
});

app.put("/api/notes/:id", auth, permit("notes", "edit"), async (req, res) => {
  const result = await pool.query(
    "UPDATE field_notes SET title = $2, body = $3, status = $4 WHERE id = $1 RETURNING *",
    [Number(req.params.id), req.body.title, req.body.body || "", req.body.status || "open"]
  );
  res.json(result.rows[0]);
});

app.get("/api/alarms", auth, permit("alarms", "view"), async (req, res) => {
  const result = await pool.query(
    `SELECT a.*, f.name AS feature_name FROM alarms a
     LEFT JOIN features f ON f.id = a.feature_id
     WHERE a.network_id = $1 ORDER BY a.created_at DESC LIMIT 200`,
    [Number(req.query.networkId)]
  );
  res.json(result.rows);
});

app.post("/api/alarms", auth, permit("alarms", "create"), async (req, res) => {
  const result = await pool.query(
    `INSERT INTO alarms (network_id, feature_id, severity, message)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [Number(req.body.networkId), req.body.featureId || null, req.body.severity || "warning", req.body.message]
  );
  res.json(result.rows[0]);
});

app.put("/api/alarms/:id", auth, permit("alarms", "edit"), async (req, res) => {
  const result = await pool.query("UPDATE alarms SET status = $2 WHERE id = $1 RETURNING *", [Number(req.params.id), req.body.status || "closed"]);
  res.json(result.rows[0]);
});

app.get("/api/log", auth, permit("log", "view"), async (_req, res) => {
  const result = await pool.query("SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 300");
  res.json(result.rows);
});

app.get("/api/bookmarks", auth, permit("maptools", "view"), async (req, res) => {
  const result = await pool.query("SELECT * FROM bookmarks WHERE network_id = $1 ORDER BY name", [Number(req.query.networkId)]);
  res.json(result.rows);
});

app.post("/api/bookmarks", auth, permit("maptools", "create"), async (req, res) => {
  const result = await pool.query(
    `INSERT INTO bookmarks (network_id, name, lng, lat, zoom, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [Number(req.body.networkId), req.body.name, req.body.lng, req.body.lat, req.body.zoom || 16, req.user.username]
  );
  res.json(result.rows[0]);
});

app.delete("/api/bookmarks/:id", auth, permit("maptools", "delete"), async (req, res) => {
  await pool.query("DELETE FROM bookmarks WHERE id = $1", [Number(req.params.id)]);
  res.json({ ok: true });
});

app.post("/api/catalog", auth, (req, res, next) => {
  const tab = req.body?.category === "default_type" ? "types" : "attributes";
  permit(tab, "create")(req, res, next);
}, async (req, res) => {
  const result = await pool.query(
    `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
     VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING *`,
    [Number(req.body.networkId), req.body.category, req.body.objectType, req.body.name, JSON.stringify(req.body.properties || {})]
  );
  let row = result.rows[0];
  if (row.category === "splitter" && req.body.properties?.instance) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const splitterId = await nextSplitterDeviceId(client);
      const named = await client.query(
        `UPDATE catalog_items
         SET name = $2, properties = properties || jsonb_build_object('splitterId', $3::int)
         WHERE id = $1 RETURNING *`,
        [row.id, `${row.name} (${splitterId})`, splitterId]
      );
      await client.query("COMMIT");
      row = named.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  await logAction(req.user.username, "catalog", { name: row.name, category: row.category });
  res.json(row);
});

app.delete("/api/catalog/:id", auth, permit("attributes", "delete"), async (req, res) => {
  const id = Number(req.params.id);
  const result = await pool.query("DELETE FROM catalog_items WHERE id = $1 AND category = 'splitter' RETURNING id", [id]);
  if (!result.rowCount) {
    res.status(404).json({ error: "Splitter not found" });
    return;
  }
  const name = `% (${id})`;
  await pool.query(
    `UPDATE splice_diagrams
     SET diagram = diagram || jsonb_build_object(
       'cards', COALESCE((
         SELECT jsonb_agg(card) FROM jsonb_array_elements(COALESCE(diagram->'cards', '[]'::jsonb)) card
         WHERE NOT (card->>'kind' = 'splitter' AND card->>'name' LIKE $1)
       ), '[]'::jsonb),
       'splitters', COALESCE((
         SELECT jsonb_agg(card) FROM jsonb_array_elements(COALESCE(diagram->'splitters', '[]'::jsonb)) card
         WHERE NOT (card->>'name' LIKE $1)
       ), '[]'::jsonb)
     )
     WHERE EXISTS (
       SELECT 1 FROM jsonb_array_elements(COALESCE(diagram->'cards', '[]'::jsonb)) card
       WHERE card->>'kind' = 'splitter' AND card->>'name' LIKE $1
     )`,
    [name]
  );
  res.json({ ok: true });
});

app.put("/api/settings", auth, (req, res, next) => {
  const keys = Object.keys(req.body || {});
  const tab = keys.length === 1 && keys[0] === "themes" ? "themes" : "preferences";
  permit(tab, "save")(req, res, next);
}, async (req, res) => {
  const entries = Object.entries(req.body || {});
  for (const [key, value] of entries) {
    await pool.query(
      `INSERT INTO app_settings (key, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, JSON.stringify(value)]
    );
  }
  res.json({ ok: true });
});

app.get("/api/users", auth, requireAdmin, async (_req, res) => {
  const result = await pool.query(
    "SELECT id, username, display_name, email, role, active, permissions, created_at FROM users ORDER BY display_name, username"
  );
  const roles = await userRoles();
  res.json({
    users: result.rows.map(publicUser),
    tabs: TABS,
    actions: ACTIONS,
    roles,
    defaults: Object.fromEntries(roles.map((role) => [role.id, defaultPermissions(role.id)]))
  });
});

app.post("/api/users", auth, requireAdmin, async (req, res) => {
  const saved = await saveUser(req, null);
  if (saved.error) {
    res.status(saved.status).json({ error: saved.error });
    return;
  }
  await logAction(req.user.username, "user.create", { username: saved.user.username, role: saved.user.role });
  res.status(201).json(saved.user);
});

app.put("/api/users/:id", auth, requireAdmin, async (req, res) => {
  const saved = await saveUser(req, Number(req.params.id));
  if (saved.error) {
    res.status(saved.status).json({ error: saved.error });
    return;
  }
  await logAction(req.user.username, "user.update", { id: saved.user.id, username: saved.user.username });
  res.json(saved.user);
});

app.post("/api/users/:id/password", auth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const password = String(req.body.password || "");
  if (password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" });
    return;
  }
  const existing = await pool.query("SELECT id FROM users WHERE id = $1", [id]);
  if (!existing.rowCount) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  const passwordHash = await bcrypt.hash(password, 10);
  await pool.query("UPDATE users SET password_hash = $2 WHERE id = $1", [id, passwordHash]);
  await logAction(req.user.username, "user.password", { id });
  res.json({ ok: true });
});

app.delete("/api/users/:id", auth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) {
    res.status(400).json({ error: "You cannot delete the account you are signed in with" });
    return;
  }
  const target = await pool.query("SELECT id, role, active FROM users WHERE id = $1", [id]);
  if (!target.rowCount) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (target.rows[0].role === "admin" && target.rows[0].active) {
    const admins = await pool.query("SELECT count(*)::int AS count FROM users WHERE role = 'admin' AND active = true");
    if (admins.rows[0].count <= 1) {
      res.status(400).json({ error: "The last active Admin cannot be deleted" });
      return;
    }
  }
  await pool.query("DELETE FROM users WHERE id = $1", [id]);
  await logAction(req.user.username, "user.delete", { id });
  res.json({ ok: true });
});

async function saveUser(req, id) {
  const displayName = String(req.body.displayName || "").trim();
  const username = String(req.body.username || "").trim();
  const email = String(req.body.email || "").trim();
  const role = String(req.body.role || "");
  const active = Boolean(req.body.active);
  const password = String(req.body.password || "");
  if (!displayName || !username) return { status: 400, error: "Full name and username are required" };
  if (!(await userRoles()).some((item) => item.id === role)) return { status: 400, error: "Choose a role" };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { status: 400, error: "Enter a valid email address" };
  if (password && password.length < 8) return { status: 400, error: "Password must be at least 8 characters" };
  if (!id && password.length < 8) return { status: 400, error: "Password must be at least 8 characters" };
  const permissions = sanitizePermissions(req.body.permissions);
  const userActions = role === "admin";
  permissions.users = { view: userActions, create: userActions, edit: userActions, delete: userActions, save: userActions };
  const duplicate = await pool.query("SELECT id FROM users WHERE lower(username) = lower($1) AND id <> $2", [username, id || 0]);
  if (duplicate.rowCount) return { status: 400, error: "That username is already in use" };
  if (id) {
    const current = await pool.query("SELECT id, role, active FROM users WHERE id = $1", [id]);
    if (!current.rowCount) return { status: 404, error: "User not found" };
    const removingAdmin = current.rows[0].role === "admin" && current.rows[0].active && (role !== "admin" || !active);
    if (removingAdmin) {
      const admins = await pool.query("SELECT count(*)::int AS count FROM users WHERE role = 'admin' AND active = true AND id <> $1", [id]);
      if (!admins.rows[0].count) return { status: 400, error: "The last active Admin cannot be changed" };
    }
    await pool.query(
      `UPDATE users SET display_name = $2, username = $3, email = $4, role = $5, active = $6, permissions = $7::jsonb WHERE id = $1`,
      [id, displayName, username, email, role, active, JSON.stringify(permissions)]
    );
    if (password) {
      const passwordHash = await bcrypt.hash(password, 10);
      await pool.query("UPDATE users SET password_hash = $2 WHERE id = $1", [id, passwordHash]);
    }
  } else {
    const passwordHash = await bcrypt.hash(password, 10);
    const created = await pool.query(
      `INSERT INTO users (username, display_name, email, password_hash, role, active, permissions)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) RETURNING id`,
      [username, displayName, email, passwordHash, role, active, JSON.stringify(permissions)]
    );
    id = created.rows[0].id;
  }
  const row = await pool.query(
    "SELECT id, username, display_name, email, role, active, permissions FROM users WHERE id = $1",
    [id]
  );
  return { user: publicUser(row.rows[0]) };
}

async function readExtraRoles() {
  const stored = await pool.query("SELECT value FROM app_settings WHERE key = 'userRoles'");
  const custom = Array.isArray(stored.rows[0]?.value) ? stored.rows[0].value : [];
  return custom.filter((role) => role && typeof role.id === "string" && typeof role.label === "string");
}

async function userRoles() {
  setExtraRoles(await readExtraRoles());
  return allRoles();
}

function rolePayload(role, roles) {
  return {
    role,
    roles,
    defaults: Object.fromEntries(roles.map((item) => [item.id, defaultPermissions(item.id)]))
  };
}

async function writeExtraRoles(list) {
  await pool.query(
    `INSERT INTO app_settings (key, value) VALUES ('userRoles', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(list)]
  );
  return userRoles();
}

app.post("/api/user-roles", auth, requireAdmin, async (req, res) => {
  const label = String(req.body.label || "").trim();
  const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  if (!id) {
    res.status(400).json({ error: "Role name is required" });
    return;
  }
  const roles = await userRoles();
  if (roles.some((role) => role.id === id || role.label.toLowerCase() === label.toLowerCase())) {
    res.status(400).json({ error: "That role already exists" });
    return;
  }
  const custom = await readExtraRoles();
  custom.push({ id, label });
  const next = await writeExtraRoles(custom);
  await logAction(req.user.username, "role.create", { role: label });
  res.status(201).json(rolePayload({ id, label }, next));
});

app.put("/api/user-roles/:id", auth, requireAdmin, async (req, res) => {
  const id = String(req.params.id || "");
  const label = String(req.body.label || "").trim();
  if (!label) {
    res.status(400).json({ error: "Role name is required" });
    return;
  }
  const roles = await userRoles();
  const current = roles.find((role) => role.id === id);
  if (!current) {
    res.status(404).json({ error: "Role not found" });
    return;
  }
  if (roles.some((role) => role.id !== id && role.label.toLowerCase() === label.toLowerCase())) {
    res.status(400).json({ error: "That role already exists" });
    return;
  }
  const custom = await readExtraRoles();
  const existing = custom.find((role) => role.id === id);
  if (existing) existing.label = label;
  else custom.push({ id, label });
  const next = await writeExtraRoles(custom);
  await logAction(req.user.username, "role.update", { role: label });
  res.json(rolePayload({ id, label }, next));
});

app.use((req, res, next) => {
  if (req.method === "GET" && (req.path === "/" || /\.(html|js|css)$/.test(req.path))) {
    res.setHeader("Cache-Control", "no-store");
  }
  next();
});
app.use(express.static(path.join(__dirname, "..", "public")));

const port = Number(process.env.PORT || 8080);

async function start() {
  await ensureSchema();
  await ensureAccess();
  await seedUser();
  await seedAdmin();
  await userRoles();
  await seedNetwork();
  const count = await pool.query("SELECT count(*)::int AS count FROM features");
  if (count.rows[0].count === 0) {
    try {
      await importData();
    } catch (error) {
      console.log(`Data import skipped: ${error.message}`);
    }
  }
  app.listen(port, () => {
    console.log(`M Insight listening on http://localhost:${port}`);
  });
}

start().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
