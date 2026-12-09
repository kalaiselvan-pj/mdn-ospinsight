import fs from "fs";
import { pool } from "../server/db.js";

const data = JSON.parse(fs.readFileSync("data/osp-types.json", "utf8"));
const networkId = (await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1")).rows[0].id;
const labels = {
  apt: "Access Point Type",
  plnt: "Aerial Strand Type",
  bdgt: "Building Type",
  dbt: "Duct Bank Type",
  eqpt: "Equipment Type",
  devicetype: "PON Splitter Type",
  patcht: "Patch Type",
  planlinetype: "Plan Line Type",
  planpointtype: "Plan Point Type",
  poletype: "Pole Type",
  rackt: "Rack Type",
  spant: "Span Type",
  spt: "Splice Point Type",
  tpt: "Term Point Type"
};

const skip = new Set(["objectid", "ospgid", "_updatetime_", "IgnoreUpdatetime"]);
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("DELETE FROM catalog_items WHERE category = 'material_type'");
  for (const [key, label] of Object.entries(labels)) {
    const rows = Array.isArray(data[key]?.all) ? data[key].all : [];
    for (const row of rows) {
      const fields = {};
      for (const [name, value] of Object.entries(row || {})) {
        if (skip.has(name)) continue;
        fields[name] = value;
      }
      const name = String(fields.xName || fields.name || fields.description || fields.product_description || "").trim();
      await client.query(
        `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
         VALUES ($1, 'material_type', $2, $3, $4::jsonb)`,
        [networkId, label, name, JSON.stringify(fields)]
      );
    }
    console.log(label, rows.length);
  }
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
}
await pool.end();
