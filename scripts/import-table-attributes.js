import fs from "fs";
import { pool } from "../server/db.js";

const data = JSON.parse(fs.readFileSync("data/osp-table-attributes.json", "utf8"));
const networkId = (await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1")).rows[0].id;
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("DELETE FROM catalog_items WHERE category IN ('table_attribute', 'table_attribute_seed')");
  for (const [xType, item] of Object.entries(data)) {
    const rows = Array.isArray(item.rows) ? item.rows : [];
    for (const row of rows) {
      const name = String(row.fieldname || "");
      if (!name) continue;
      const properties = { ...row, xType, label: item.label };
      await client.query(
        `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
         VALUES ($1, 'table_attribute', $2, $3, $4::jsonb)`,
        [networkId, xType, name, JSON.stringify(properties)]
      );
      await client.query(
        `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
         VALUES ($1, 'table_attribute_seed', $2, $3, $4::jsonb)`,
        [networkId, xType, name, JSON.stringify(properties)]
      );
    }
    console.log(item.label || xType, rows.length);
  }
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
}
await pool.end();
