import { pool } from "../server/db.js";

const r = await pool.query(
  "SELECT id, name, properties FROM catalog_items WHERE category = 'material_type' AND object_type = 'PON Splitter Type' ORDER BY id"
);
for (const row of r.rows) {
  const p = row.properties || {};
  console.log(JSON.stringify({
    id: row.id,
    name: row.name,
    capacity: p.capacity,
    power_draw: p.power_draw,
    power_draw_units: p.power_draw_units,
    splitter: p.splitter,
    strandsType: Array.isArray(p.strands) ? "array" : typeof p.strands,
    strands: p.strands,
    connections: p.connections,
    keys: Object.keys(p)
  }, null, 2));
}
await pool.end();
