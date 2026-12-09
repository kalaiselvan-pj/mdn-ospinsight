import fs from "fs";
import { pool } from "../server/db.js";

const names = JSON.parse(fs.readFileSync("data/osp-default-names.json", "utf8"));
const dropdowns = JSON.parse(fs.readFileSync("data/osp-dropdowns.json", "utf8"));
const networkId = (await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1")).rows[0].id;

const LOOKUP_MAP = {
  City: "city",
  State: "state",
  Zip: "zip",
  "Install Company": "installcompany",
  Stage: "stage",
  Priority: "priority",
  Owner: "owner",
  "Medium Units": "units",
  Initiator: "initiator",
  "Term. Point Designation": "designation",
  "Pole Designation": "poledesignation",
  Manufacturer: "manufacturer",
  Placement: "placement",
  Designated: "designated",
  "Plate Marking": "platemarking",
  "Pole Type": "poletype",
  "Aerial Strand Type": "aerialstrandtype",
  Category: "category",
  "Connector Type": "termtype",
  Directions: "directions",
  Side: "side",
  "Port Status": "status",
  "building:floors": "floors",
  "building:city": "city"
};

const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("DELETE FROM catalog_items WHERE category IN ('default_object_name', 'osp_dropdown')");
  for (const row of names) {
    const label = String(row.s3 || row.s1 || "");
    if (!label) continue;
    await client.query(
      `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
       VALUES ($1, 'default_object_name', $2, $3, $4::jsonb)`,
      [networkId, String(row.s1 || label), label, JSON.stringify(row)]
    );
  }
  const lookupRows = {};
  for (const item of dropdowns.list || []) {
    const key = String(item.s1 || "");
    if (!key) continue;
    const rows = dropdowns.items?.[key]?.rows || [];
    if (!rows.length) {
      await client.query(
        `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
         VALUES ($1, 'osp_dropdown', $2, $3, $4::jsonb)`,
        [networkId, key, "", JSON.stringify({ s1: key })]
      );
    }
    for (const row of rows) {
      const value = String(row.s2 ?? "");
      await client.query(
        `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
         VALUES ($1, 'osp_dropdown', $2, $3, $4::jsonb)`,
        [networkId, key, value, JSON.stringify(row)]
      );
      const lookupKey = LOOKUP_MAP[key];
      if (lookupKey && value) {
        if (!lookupRows[lookupKey]) lookupRows[lookupKey] = [];
        lookupRows[lookupKey].push({ name: value, value, sort: Number(row.n1 ?? lookupRows[lookupKey].length) });
      }
    }
    console.log(key, rows.length);
  }
  for (const [objectType, rows] of Object.entries(lookupRows)) {
    await client.query("DELETE FROM catalog_items WHERE category = 'osp_lookup' AND object_type = $1", [objectType]);
    const seen = new Set();
    await client.query(
      `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
       VALUES ($1, 'osp_lookup', $2, $3, $4::jsonb)`,
      [networkId, objectType, "", JSON.stringify({ value: "", sort: -1 })]
    );
    let sort = 0;
    for (const row of rows) {
      if (seen.has(row.value)) continue;
      seen.add(row.value);
      await client.query(
        `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
         VALUES ($1, 'osp_lookup', $2, $3, $4::jsonb)`,
        [networkId, objectType, row.name, JSON.stringify({ value: row.value, sort })]
      );
      sort += 1;
    }
  }
  await client.query("COMMIT");
  console.log("default names", names.length, "dropdowns", (dropdowns.list || []).length);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
}
await pool.end();
