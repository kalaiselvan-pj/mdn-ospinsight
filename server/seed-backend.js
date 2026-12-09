import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { pool } from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const seedFile = path.join(__dirname, "..", "scripts", "seed", "backend-settings.json");

const DROPDOWN_LOOKUP = {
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
  "building:city": "city",
  Floors: "floors",
  "MEDIANET WIFI": "medianetwifi",
  "Cable Size": "cablesize",
  planpxType: "planpxtype",
  planlxType: "planlxtype",
  planpxDesignation: "planpxdesignation",
  planlxDesignation: "planlxdesignation"
};

const MATERIAL_TYPE_LABELS = {
  apt: "Access Point Type",
  plnt: "Aerial Strand Type",
  bdgt: "Building Type",
  dbt: "Duct Bank Type",
  eqpt: "Equipment Type",
  devicetype: "PON Splitter Type",
  patcht: "Patch Type",
  planlinetype: "Plan Line Type",
  planpointtype: "Plan Point Type",
  poletype: "Pole Type",
  rackt: "Rack Type",
  spant: "Span Type",
  spt: "Splice Point Type",
  tpt: "Term Point Type"
};

const MATERIAL_TYPE_LOOKUP = {
  apt: "access_pointtypeid",
  plnt: "pole_linetypeid",
  bdgt: "buildingtypeid",
  spt: "enclosuretypeid",
  tpt: "fibermngrtypeid",
  spant: "spantypeid",
  devicetype: "devicetypeid",
  eqpt: "equipmenttypeid",
  rackt: "racktypeid",
  dbt: "ductbanktypeid",
  patcht: "patchtypeid",
  poletype: "poletypeid",
  planlinetype: "planlinetypeid",
  planpointtype: "planpointtypeid"
};

const SKIP = new Set(["objectid", "ospgid", "_updatetime_", "IgnoreUpdatetime"]);
const MAP_FIELD_TYPES = new Set(["ap", "bdg", "cab", "eqp", "floor", "planl", "planp", "rack", "room", "sp", "tp"]);

function kept(row) {
  const out = {};
  for (const [key, value] of Object.entries(row || {})) {
    if (SKIP.has(key)) continue;
    out[key] = value;
  }
  return out;
}

async function countCategory(client, category) {
  const result = await client.query(
    "SELECT COUNT(*)::int AS n FROM catalog_items WHERE category = $1",
    [category]
  );
  return result.rows[0].n;
}

async function addLookupValues(client, networkId, key, values) {
  const existing = await client.query(
    "SELECT name FROM catalog_items WHERE category = 'osp_lookup' AND object_type = $1",
    [key]
  );
  const seen = new Set(existing.rows.map((row) => row.name));
  let sort = 0;
  let added = 0;
  if (!existing.rowCount && values.some((value) => String(value || "").trim())) {
    await client.query(
      `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
       VALUES ($1, 'osp_lookup', $2, '', $3::jsonb)`,
      [networkId, key, JSON.stringify({ value: "", sort: -1 })]
    );
    seen.add("");
  } else if (existing.rowCount) {
    const max = await client.query(
      `SELECT COALESCE(MAX(CASE WHEN properties->>'sort' ~ '^-?[0-9]+$' THEN (properties->>'sort')::int ELSE -1 END), -1) AS n
       FROM catalog_items WHERE category = 'osp_lookup' AND object_type = $1`,
      [key]
    );
    sort = Number(max.rows[0].n) + 1;
  }
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    await client.query(
      `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
       VALUES ($1, 'osp_lookup', $2, $3, $4::jsonb)`,
      [networkId, key, value, JSON.stringify({ value, sort })]
    );
    sort += 1;
    added += 1;
  }
  return added;
}

export async function seedBackendSettings() {
  if (!fs.existsSync(seedFile)) {
    console.log("Backend settings seed file was not found.");
    return;
  }
  const data = JSON.parse(fs.readFileSync(seedFile, "utf8"));
  const network = await pool.query("SELECT id FROM networks ORDER BY id LIMIT 1");
  const networkId = network.rows[0]?.id;
  if (!networkId) return;

  const client = await pool.connect();
  const summary = { names: 0, dropdowns: 0, dropdownItems: 0, lookups: 0, materials: 0, attributes: 0, fieldDefs: 0, styles: 0 };
  try {
    await client.query("BEGIN");

    if ((await countCategory(client, "default_object_name")) === 0) {
      for (const row of data.names || []) {
        const label = String(row.s3 || "").trim();
        const key = String(row.s1 || label).trim();
        if (!label || !key) continue;
        const properties = { s1: key, s2: row.s2 ?? "", s3: label, s4: row.s4 ?? null, n1: row.n1 ?? null, n2: row.n2 ?? null, defaultsid: row.defaultsid ?? null };
        await client.query(
          `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
           VALUES ($1, 'default_object_name', $2, $3, $4::jsonb)`,
          [networkId, key, label, JSON.stringify(properties)]
        );
        summary.names += 1;
      }
    }

    if ((await countCategory(client, "osp_dropdown")) === 0) {
      for (const list of data.dropdowns || []) {
        const name = String(list.name || list.dropdown?.s1 || "").trim();
        if (!name) continue;
        const rows = (list.rows || []).filter((row) => String(row.s2 || "").trim());
        summary.dropdowns += 1;
        if (!rows.length) {
          await client.query(
            `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
             VALUES ($1, 'osp_dropdown', $2, '', $3::jsonb)`,
            [networkId, name, JSON.stringify({ s1: name })]
          );
          continue;
        }
        for (const row of rows) {
          const value = String(row.s2);
          const properties = { ...kept(row), s1: name, s2: value };
          await client.query(
            `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
             VALUES ($1, 'osp_dropdown', $2, $3, $4::jsonb)`,
            [networkId, name, value, JSON.stringify(properties)]
          );
          summary.dropdownItems += 1;
        }
      }
    }

    const lookupValues = new Map();
    const addLookup = (key, value) => {
      const text = String(value || "").trim();
      if (!key || !text) return;
      const values = lookupValues.get(key) || [];
      values.push(text);
      lookupValues.set(key, values);
    };
    for (const list of data.dropdowns || []) {
      const key = DROPDOWN_LOOKUP[String(list.name || "").trim()];
      if (!key) continue;
      for (const row of list.rows || []) addLookup(key, row.s2);
    }
    for (const [name, rows] of Object.entries(data.defaults || {})) {
      const key = DROPDOWN_LOOKUP[name] || (name === "Status" ? "status" : name === "manufacturer" ? "manufacturer" : name === "Floors" ? "floors" : "");
      if (!key || !Array.isArray(rows)) continue;
      for (const row of rows) addLookup(key, row.s2);
    }
    for (const [key, values] of lookupValues) {
      summary.lookups += await addLookupValues(client, networkId, key, values);
    }

    if ((await countCategory(client, "material_type")) === 0) {
      for (const [key, rows] of Object.entries(data.materials || {})) {
        const label = MATERIAL_TYPE_LABELS[key];
        if (!label || !Array.isArray(rows)) continue;
        for (const row of rows) {
          const fields = kept(row);
          const name = String(fields.xName || fields.name || fields.description || "").trim();
          if (!name) continue;
          await client.query(
            `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
             VALUES ($1, 'material_type', $2, $3, $4::jsonb)`,
            [networkId, label, name, JSON.stringify(fields)]
          );
          summary.materials += 1;
        }
        const lookup = MATERIAL_TYPE_LOOKUP[key];
        if (!lookup || !rows.some((row) => String(row.xName || row.name || row.description || "").trim())) continue;
        const existing = await client.query(
          "SELECT COUNT(*)::int AS n FROM catalog_items WHERE category = 'osp_lookup' AND object_type = $1",
          [lookup]
        );
        if (existing.rows[0].n > 0) continue;
        await client.query(
          `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
           VALUES ($1, 'osp_lookup', $2, '(No Assigned Type)', $3::jsonb)`,
          [networkId, lookup, JSON.stringify({ value: "", sort: -1 })]
        );
        const seen = new Set([""]);
        let sort = 0;
        for (const row of rows) {
          const value = String(row.xId ?? "");
          if (!value || seen.has(value)) continue;
          seen.add(value);
          const itemName = String(row.xName || row.name || "").trim();
          const display = key === "tpt" && row.capacity != null
            ? `(${row.capacity} port${Number(row.capacity) === 1 ? "" : "s"}) ${itemName}`
            : itemName;
          if (!display) continue;
          await client.query(
            `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
             VALUES ($1, 'osp_lookup', $2, $3, $4::jsonb)`,
            [networkId, lookup, display, JSON.stringify({ value, sort, xId: row.xId, capacity: row.capacity ?? null })]
          );
          sort += 1;
        }
      }
    }

    for (const [xType, rows] of Object.entries(data.attributes || {})) {
      if (!Array.isArray(rows) || !rows.length) continue;
      const stored = await client.query(
        "SELECT COUNT(*)::int AS n FROM catalog_items WHERE category = 'table_attribute' AND object_type = $1",
        [xType]
      );
      const seeded = await client.query(
        "SELECT COUNT(*)::int AS n FROM catalog_items WHERE category = 'table_attribute_seed' AND object_type = $1",
        [xType]
      );
      if (stored.rows[0].n > 0 && seeded.rows[0].n > 0) continue;
      const defs = await client.query("SELECT COUNT(*)::int AS n FROM field_defs WHERE x_type = $1", [xType]);
      const fillDefs = MAP_FIELD_TYPES.has(xType) && defs.rows[0].n === 0;
      for (const row of rows) {
        const name = String(row.fieldname || "").trim();
        if (!name) continue;
        const properties = { ...kept(row), xType, fieldname: name };
        if (stored.rows[0].n === 0) {
          await client.query(
            `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
             VALUES ($1, 'table_attribute', $2, $3, $4::jsonb)`,
            [networkId, xType, name, JSON.stringify(properties)]
          );
          summary.attributes += 1;
        }
        if (seeded.rows[0].n === 0) {
          await client.query(
            `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
             VALUES ($1, 'table_attribute_seed', $2, $3, $4::jsonb)`,
            [networkId, xType, name, JSON.stringify(properties)]
          );
        }
        if (fillDefs) {
          await client.query(
            `INSERT INTO field_defs (x_type, fieldname, caption, fieldorder, visible, required)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (x_type, fieldname) DO NOTHING`,
            [xType, name, String(row.caption || name), Number(row.fieldorder || 0), Boolean(row.visible), Boolean(row.required)]
          );
          summary.fieldDefs += 1;
        }
      }
    }

    if ((await countCategory(client, "ospi_style")) === 0) {
      const osp = data.styles?.osp && typeof data.styles.osp === "object" ? data.styles.osp : {};
      const mi = data.styles?.mi && typeof data.styles.mi === "object" ? data.styles.mi : {};
      for (const xType of new Set([...Object.keys(osp), ...Object.keys(mi)])) {
        if (!Array.isArray(osp[xType]) && !Array.isArray(mi[xType])) continue;
        const ospstyle = Array.isArray(osp[xType]) ? osp[xType] : mi[xType];
        const mistyle = Array.isArray(mi[xType]) ? mi[xType] : ospstyle;
        await client.query(
          `INSERT INTO catalog_items (network_id, category, object_type, name, properties)
           VALUES ($1, 'ospi_style', $2, $2, $3::jsonb)`,
          [networkId, xType, JSON.stringify({ ospstyle, mistyle, render: 1 })]
        );
        summary.styles += 1;
      }
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  console.log(
    `Backend settings seeded: names ${summary.names}, dropdown lists ${summary.dropdowns}, dropdown items ${summary.dropdownItems}, new lookup values ${summary.lookups}, materials ${summary.materials}, attributes ${summary.attributes}, field definitions ${summary.fieldDefs}, styles ${summary.styles}`
  );
}
