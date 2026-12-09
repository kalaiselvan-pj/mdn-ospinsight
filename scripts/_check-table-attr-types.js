import dotenv from "dotenv";
dotenv.config();
import { pool } from "../server/db.js";

const r = await pool.query(
  "SELECT object_type, COUNT(*)::int AS n FROM catalog_items WHERE category='table_attribute' GROUP BY object_type ORDER BY object_type"
);
console.log(r.rows.map((row) => `${row.object_type} ${row.n}`).join("\n"));
console.log("TYPES", r.rows.length);
await pool.end();

const login = await fetch("http://localhost:8080/api/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ username: process.env.SEED_USER, password: process.env.SEED_PASSWORD })
});
const auth = await login.json();
const token = auth.token || auth.accessToken || auth.data?.token;
console.log("login", login.status, Object.keys(auth), Boolean(token));
const samples = ["ap", "port", "wo", "id", "task", "link", "dev", "rt", "sd", "str", "reel", "pole_attachment", "tpt"];
for (const xType of samples) {
  const res = await fetch(`http://localhost:8080/api/table-attributes/${xType}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const json = await res.json();
  console.log(xType, res.status, Array.isArray(json) ? json.length : json.error || json);
}
