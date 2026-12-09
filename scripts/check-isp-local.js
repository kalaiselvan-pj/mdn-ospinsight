import dotenv from "dotenv";
import pg from "pg";
dotenv.config();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const building = await pool.query(
  "SELECT id, name, source_id FROM features WHERE x_type = 'bdg' AND source_id = 16433 LIMIT 5"
);
console.log("BDG-16433", building.rows);
const defs = await pool.query(
  "SELECT x_type, count(*)::int AS n FROM field_defs WHERE x_type = ANY($1) GROUP BY 1 ORDER BY 1",
  [["room", "floor", "rack", "eqp"]]
);
console.log("field_defs", defs.rows);
const leftover = await pool.query(
  "SELECT x_type, count(*)::int AS n FROM features WHERE x_type = ANY($1) GROUP BY 1",
  [["room", "floor", "rack", "eqp"]]
);
console.log("isp leftover", leftover.rows);
await pool.end();
