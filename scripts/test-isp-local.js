import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: path.join(root, ".env") });

const base = `http://127.0.0.1:${process.env.PORT || 8080}`;
async function loginWith(username, password) {
  if (!username || !password) return null;
  const result = await fetch(`${base}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password })
  }).then((response) => response.json());
  return result.token ? result : null;
}

const login = await loginWith(process.env.SEED_USER, process.env.SEED_PASSWORD)
  || await loginWith(process.env.ADMIN_USER, process.env.ADMIN_PASSWORD);
if (!login?.token) throw new Error("local login failed");
console.log("logged in as", login.user?.username || "local");
const headers = { Authorization: `Bearer ${login.token}`, "content-type": "application/json" };

async function api(pathname, options = {}) {
  const response = await fetch(base + pathname, { headers, ...options });
  const json = await response.json();
  if (!response.ok) throw new Error(`${pathname} ${json.error || response.status}`);
  return json;
}

const boot = await api("/api/bootstrap");
const defs = Object.fromEntries(["room", "floor", "rack", "eqp"].map((xType) => [
  xType,
  boot.fieldDefs.filter((field) => field.x_type === xType).map((field) => field.fieldname)
]));
console.log("field_defs", Object.fromEntries(Object.entries(defs).map(([key, rows]) => [key, rows.length])));

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const building = await pool.query(
  `SELECT id, name, source_id, x_type, network_id FROM features
   WHERE x_type = 'bdg' AND name = 'BDG-16433'
   LIMIT 1`
);
const parent = building.rows[0] || (await pool.query(
  "SELECT id, name, source_id, x_type, network_id FROM features WHERE x_type = 'bdg' ORDER BY id LIMIT 1"
)).rows[0];
if (!parent) throw new Error("No local building found");
console.log("parent", parent.name, parent.id);

const created = [];
for (const kind of ["Room", "Floor", "Rack", "Equipment"]) {
  const row = await api(`/api/features/${parent.id}/isp`, {
    method: "POST",
    body: JSON.stringify({ kind })
  });
  created.push(row);
  console.log("created", kind, row.message, row.name, row.xType, "buildingid", row.properties?.buildingid, "x_table", row.properties?.x_table);
}

const room = created.find((item) => item.xType === "room");
const opened = await api(`/api/features/${room.id}`);
console.log("room fields", opened.ispOptions, Object.keys(opened.properties).slice(0, 12).join(","));
console.log("related on building after create", (await api(`/api/features/${parent.id}`)).related.filter((item) => ["room", "floor", "rack", "eqp"].includes(item.xType)).map((item) => item.name));

const saved = await api(`/api/features/${room.id}`, {
  method: "PUT",
  body: JSON.stringify({
    name: `${room.name}-edit`,
    properties: { ...opened.properties, name: `${room.name}-edit`, phone: "12345", entry_info: "lobby" },
    geometry: opened.geometry,
    style: opened.style
  })
});
console.log("edited room", saved.name, saved.properties.phone, saved.properties.entry_info);

const map = await api(`/api/features?networkId=${parent.network_id || boot.networks[0].id}&west=73&east=74&south=4&north=5&zoom=18`);
const leaked = (map.features || []).filter((item) => ["room", "floor", "rack", "eqp"].includes(item.xType));
console.log("map isp leak", leaked.length, "mode", map.mode);

const reports = await api("/api/reports");
console.log("reports source", reports.source, "gpon", reports.networks?.[0]);

for (const item of created) {
  await api(`/api/features/${item.id}`, { method: "DELETE" });
}
const leftover = await pool.query(
  "SELECT name, x_type FROM features WHERE id = ANY($1::int[])",
  [created.map((item) => item.id)]
);
console.log("deleted leftover", leftover.rowCount);
await pool.end();
console.log("isp local test ok");
