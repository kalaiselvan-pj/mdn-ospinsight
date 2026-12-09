import fs from "fs";
import { pool } from "../server/db.js";

const data = JSON.parse(fs.readFileSync("data/lookups.json", "utf8"));
const networkId = (await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1")).rows[0].id;

function fiberCount(name) {
  const match = String(name || "").match(/(\d+)/);
  return match ? Number(match[1]) : 9999;
}

function termLabel(row) {
  const ports = Number(row.capacity ?? 0);
  return `(${ports} port${ports === 1 ? "" : "s"}) ${row.xName}`;
}

const rows = [];

function addBlank(objectType, label) {
  rows.push({ objectType, name: label, value: "", sort: -1 });
}

function addDefaults(objectType, key, { blank = "" } = {}) {
  const list = data.defaults[key];
  if (!Array.isArray(list) || !list.length) return;
  if (blank !== null) addBlank(objectType, blank);
  const seen = new Set();
  for (const item of list) {
    if (!item.s2 || item.s2 === "New Dropdown Item" || seen.has(item.s2)) continue;
    seen.add(item.s2);
    rows.push({ objectType, name: item.s2, value: item.s2, sort: Number(item.n1 ?? item.id ?? 0) });
  }
}

function addMaterials(objectType, key, labelFor, blankLabel) {
  const list = data.materials[key];
  if (!Array.isArray(list) || !list.length) return;
  if (blankLabel) addBlank(objectType, blankLabel);
  const sorted = [...list].sort((a, b) => {
    const left = objectType === "fibermngrtypeid" ? Number(a.capacity ?? 0) : objectType === "spantypeid" ? Number(a.strands ?? fiberCount(a.xName)) : fiberCount(a.xName);
    const right = objectType === "fibermngrtypeid" ? Number(b.capacity ?? 0) : objectType === "spantypeid" ? Number(b.strands ?? fiberCount(b.xName)) : fiberCount(b.xName);
    return left - right || String(a.xName).localeCompare(String(b.xName));
  });
  sorted.forEach((item, index) => {
    const id = item.fibermngrtypeid ?? item.enclosuretypeid ?? item.buildingtypeid ?? item.access_pointtypeid ?? item.spantypeid ?? item.devicetypeid ?? item.xId;
    rows.push({
      objectType,
      name: labelFor(item),
      value: String(id),
      sort: index,
      properties: { value: String(id), sort: index, xId: item.xId, capacity: item.capacity ?? null }
    });
  });
}

addDefaults("city", "City");
addDefaults("state", "State");
addDefaults("zip", "Zip");
addDefaults("installcompany", "Install Company");
addDefaults("stage", "Stage");
addDefaults("priority", "Priority");
addDefaults("owner", "Owner");
addDefaults("units", "Medium Units");
addDefaults("initiator", "Initiator");
addDefaults("designation", "Term. Point Designation");
addDefaults("poledesignation", "Pole Designation");
addDefaults("planpxdesignation", "planpxDesignation");
addDefaults("planlxdesignation", "planlxDesignation");
addDefaults("manufacturer", "Manufacturer");
addDefaults("placement", "Placement");
addDefaults("designated", "Designated");
addDefaults("platemarking", "Plate Marking");
addDefaults("poletype", "Pole Type");
addDefaults("aerialstrandtype", "Aerial Strand Type");
addDefaults("category", "Category");
addDefaults("termtype", "Connector Type");
addDefaults("directions", "Directions");
addDefaults("side", "Side");
addDefaults("status", "Status");
addDefaults("planpxtype", "planpxType");
addDefaults("planlxtype", "planlxType");
addDefaults("floors", "Floors");
addDefaults("medianetwifi", "MEDIANET WIFI");
addDefaults("cablesize", "Cable Size");

addMaterials("enclosuretypeid", "spt", (item) => item.xName, "(No Assigned Type)");
addMaterials("fibermngrtypeid", "tpt", termLabel, "(No Assigned Type)");
addMaterials("buildingtypeid", "bdgt", (item) => item.xName, "(No Assigned Type)");
addMaterials("access_pointtypeid", "apt", (item) => item.xName, "(No Assigned Type)");
addMaterials("spantypeid", "spant", (item) => item.xName, "(No Assigned Type)");
addMaterials("devicetypeid", "devicetype", (item) => item.xName, "(No Assigned Type)");

if (Array.isArray(data.workorders) && data.workorders.length) {
  addBlank("workorderid", "(No Assigned Work Order)");
  data.workorders.forEach((item, index) => {
    rows.push({ objectType: "workorderid", name: item.xName, value: String(item.xId), sort: index });
  });
}

const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("DELETE FROM catalog_items WHERE category = 'osp_lookup'");
  await client.query(
    "DELETE FROM catalog_items WHERE category = 'default_type' AND object_type = ANY($1::text[])",
    [["Building Type", "Access Point Type", "Splice Point Type", "Term Point Type", "Span Type", "PON Splitter Type"]]
  );
  for (const row of rows) {
    const properties = row.properties || { value: row.value, sort: row.sort };
    await client.query(
      `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
       VALUES ($1, 'osp_lookup', $2, $3, $4::jsonb)`,
      [networkId, row.objectType, row.name, JSON.stringify(properties)]
    );
  }
  const sidebar = [
    ["Building Type", "bdgt"],
    ["Access Point Type", "apt"],
    ["Splice Point Type", "spt"],
    ["Term Point Type", "tpt"],
    ["Span Type", "spant"],
    ["PON Splitter Type", "devicetype"]
  ];
  for (const [label, key] of sidebar) {
    const list = data.materials[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      await client.query(
        `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
         VALUES ($1, 'default_type', $2, $3, $4::jsonb)`,
        [networkId, label, item.xName, JSON.stringify({ xId: item.xId, source: key })]
      );
    }
  }
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
}

const summary = {};
for (const row of rows) summary[row.objectType] = (summary[row.objectType] || 0) + 1;
console.log("lookup options", summary);
await pool.end();
