import fs from "fs";
import { pool } from "../server/db.js";

const data = JSON.parse(fs.readFileSync("data/osp-splitter-strands.json", "utf8"));
const skip = new Set(["objectid", "_updatetime_", "IgnoreUpdatetime", "parentXObject"]);

function clean(row) {
  const out = {};
  for (const [key, value] of Object.entries(row || {})) {
    if (skip.has(key)) continue;
    out[key] = value;
  }
  return out;
}

const result = await pool.query(
  "SELECT id, name, properties FROM catalog_items WHERE category = 'material_type' AND object_type = 'PON Splitter Type'"
);

for (const row of result.rows) {
  const properties = row.properties && typeof row.properties === "object" ? row.properties : {};
  const xId = String(properties.xId ?? properties.devicetypeid ?? "");
  const harvested = data[xId] || data[Number(xId)];
  if (!harvested) {
    console.log("skip", row.name, xId);
    continue;
  }
  const strands = (harvested.strands || []).map(clean).sort((a, b) => Number(a.num) - Number(b.num));
  const links = (harvested.links || []).map(clean);
  properties.strands = strands;
  properties.connections = links;
  await pool.query(
    "UPDATE catalog_items SET properties = $2::jsonb WHERE id = $1",
    [row.id, JSON.stringify(properties)]
  );
  console.log(row.name, "strands", strands.length, "links", links.length);
}

await pool.end();
