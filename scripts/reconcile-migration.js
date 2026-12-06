import fs from "fs";
import { pool } from "../server/db.js";

const attributes = JSON.parse(fs.readFileSync("data/attributes.json", "utf8"));
const idField = {
  bdg: "buildingid", ap: "access_pointid", cab: "cableid", sp: "enclosureid", tp: "fibermngrid"
};

const db = await pool.query(`
  SELECT x_type,
    count(*)::int AS total,
    count(*) FILTER (WHERE centroid_lat < 2)::int AS addu,
    count(*) FILTER (WHERE centroid_lat >= 4.2)::int AS hulhumale,
    count(*) FILTER (WHERE centroid_lat >= 4.14 AND centroid_lat < 4.2)::int AS male,
    count(*) FILTER (WHERE centroid_lat >= 2 AND centroid_lat < 4.14)::int AS other,
    count(*) FILTER (WHERE source_id IS NULL)::int AS local_only
  FROM features
  GROUP BY x_type
  ORDER BY total DESC
`);
console.log("database");
console.table(db.rows);

const sample = await pool.query(`
  SELECT id, x_type, source_id, name, centroid_lat, centroid_lng,
         properties->>'enclosuretypeid' AS enclosuretypeid,
         properties->>'fibermngrtypeid' AS fibermngrtypeid,
         properties->>'designation' AS designation,
         properties->>'city' AS city,
         geometry->>'type' AS geom
  FROM features
  WHERE name IN ('FDC-501', 'SP-00002')
     OR (x_type = 'sp' AND source_id = 1541)
  ORDER BY source_id
  LIMIT 8
`);
console.log("samples", sample.rows);

for (const xType of ["bdg", "tp", "cab", "sp", "ap"]) {
  const ids = new Set((await pool.query("SELECT source_id FROM features WHERE x_type = $1 AND source_id IS NOT NULL", [xType])).rows.map((row) => Number(row.source_id)));
  const missing = [];
  for (const row of attributes[xType] || []) {
    const id = Number(row[idField[xType]] || 0);
    if (id && !ids.has(id)) missing.push({ id, name: row.name || "", city: row.city || "" });
  }
  console.log("attributes without geometry", xType, missing.length, missing.slice(0, 8));
}

const lookups = await pool.query(`
  SELECT object_type, count(*)::int AS options
  FROM catalog_items WHERE category = 'osp_lookup'
  GROUP BY object_type ORDER BY object_type
`);
console.log("lookups", lookups.rows);
await pool.end();
