import { pool } from "../server/db.js";

const cols = await pool.query(`
  SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
  WHERE table_name = 'catalog_items'
  ORDER BY ordinal_position
`);
console.log(cols.rows);
const sample = await pool.query(
  "SELECT object_type, properties FROM catalog_items WHERE category = 'ospi_style' ORDER BY id"
);
console.log("count", sample.rowCount);
console.log(JSON.stringify(sample.rows, null, 2));
await pool.end();
