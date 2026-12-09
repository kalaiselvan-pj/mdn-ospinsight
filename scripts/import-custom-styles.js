import fs from "fs";
import { pool } from "../server/db.js";

const data = JSON.parse(fs.readFileSync("data/osp-custom-styles.json", "utf8"));
const networkId = (await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1")).rows[0].id;
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("DELETE FROM catalog_items WHERE category = 'custom_style'");
  let count = 0;
  for (const [xType, item] of Object.entries(data)) {
    if (xType === "span") continue;
    const rows = Array.isArray(item.rows) ? item.rows : [];
    for (const [index, row] of rows.entries()) {
      const record = {
        ord: index,
        field: String(row.field || ""),
        value: String(row.value || ""),
        ospstyle: Array.isArray(row.ospstyle) ? row.ospstyle : [],
        customobjid: Number(row.customobjid != null ? row.customobjid : -1),
        customobjdefid: Number(row.customobjdefid != null ? row.customobjdefid : -1)
      };
      await client.query(
        `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
         VALUES ($1, 'custom_style', $2, $3, $4::jsonb)`,
        [networkId, xType, `${index}:${record.field || "style"}:${record.value || ""}`, JSON.stringify(record)]
      );
      count += 1;
    }
  }
  await client.query("COMMIT");
  console.log("custom styles", count);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
