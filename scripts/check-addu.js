import dotenv from "dotenv";
import { pool } from "../server/db.js";
dotenv.config();
const r = await pool.query(`
  SELECT
    count(*) FILTER (WHERE centroid_lat < 0)::int AS south,
    count(*) FILTER (WHERE centroid_lat BETWEEN 0.5 AND 1)::int AS addu,
    count(*)::int AS total
  FROM features
`);
console.log(r.rows[0]);
const t = await pool.query("SELECT x_type, count(*)::int AS n FROM features GROUP BY 1 ORDER BY n DESC");
console.log(t.rows);
await pool.end();
