import fs from "fs";
import { pool } from "../server/db.js";

const styles = JSON.parse(fs.readFileSync("data/osp-ospi-styles.json", "utf8"));
const networkId = (await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1")).rows[0].id;
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("DELETE FROM catalog_items WHERE category = 'ospi_style'");
  for (const [xType, ospstyle] of Object.entries(styles)) {
    await client.query(
      `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
       VALUES ($1, 'ospi_style', $2, $3, $4::jsonb)`,
      [networkId, xType, xType, JSON.stringify({ ospstyle })]
    );
  }
  await client.query("COMMIT");
  console.log("ospi styles", Object.keys(styles).length);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
