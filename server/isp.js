export const ISP_XTYPES = ["room", "floor", "rack", "eqp"];

export const ISP_KIND_TO_TYPE = {
  Room: "room",
  Floor: "floor",
  Rack: "rack",
  Equipment: "eqp",
  room: "room",
  floor: "floor",
  rack: "rack",
  eqp: "eqp",
  equipment: "eqp"
};

export const ISP_TABLE = {
  room: "room",
  floor: "floor",
  rack: "rack",
  eqp: "equipment"
};

export const ISP_ID_FIELD = {
  room: "roomid",
  floor: "floorid",
  rack: "rackid",
  eqp: "equipmentid"
};

export const ISP_CREATED_MESSAGE = {
  room: "Room created",
  floor: "Floor created",
  rack: "Rack created",
  eqp: "Equipment created"
};

const AUDIT_FIELDS = [
  ["createtime", "Create Time", 200],
  ["createuser", "Create User", 201],
  ["updatetime", "Update Time", 202],
  ["updateuser", "Update User", 203]
];

const EXTRA_FIELDS = Array.from({ length: 36 }, (_, index) => [
  `ea${index + 1}`,
  `ea${index + 1}`,
  160 + index
]);

function defs(xType, rows) {
  return rows.map(([fieldname, caption, fieldorder, extra = {}]) => ({
    x_type: xType,
    fieldname,
    caption,
    fieldorder,
    visible: extra.visible !== false,
    required: Boolean(extra.required)
  }));
}

export function ispFieldDefs() {
  return [
    ...defs("room", [
      ["roomid", "roomid", 1],
      ["name", "name", 2],
      ["x_table", "x_table", 3],
      ["x_id", "x_id", 4],
      ["floorid", "floorid", 5],
      ["floor", "floor", 6],
      ["pos", "pos", 7],
      ["entry_info", "entry_info", 8],
      ["phone", "phone", 9],
      ["locationxobject", "Location", 10],
      ["createtime", "Create Time", 11],
      ["createuser", "Create User", 12],
      ["updatetime", "updatetime", 13],
      ["updateuser", "updateuser", 14],
      ["buildingid", "buildingid", 15, { visible: false }],
      ["x_id_desc", "x_id_desc", 16, { visible: false }],
      ...EXTRA_FIELDS.map(([fieldname, caption, fieldorder]) => [fieldname, caption, fieldorder, { visible: false }])
    ]),
    ...defs("floor", [
      ["floorid", "Floor Id", 1],
      ["name", "Name", 2],
      ["pos", "Pos", 3],
      ["createtime", "Create Time", 4],
      ["createuser", "Create User", 5],
      ["updatetime", "Update Time", 6],
      ["updateuser", "Update User", 7],
      ["locationxobject", "Location", 8, { visible: false }],
      ["x_id", "X ID", 9, { visible: false }],
      ["x_table", "X Table", 10, { visible: false }],
      ["buildingid", "Building Id", 11, { visible: false }],
      ...EXTRA_FIELDS.map(([fieldname, caption, fieldorder]) => [fieldname, caption, fieldorder, { visible: false }])
    ]),
    ...defs("rack", [
      ["rackid", "Rack Id", 1],
      ["racktypeid", "Rack Type", 2],
      ["name", "Name", 3],
      ["description", "Description", 4],
      ["manufacturer", "Manufacturer", 5],
      ["modelnumber", "Model Number", 6],
      ["rack_unit", "rackunit", 7],
      ["height", "Height", 8],
      ["width", "Width", 9],
      ["depth", "Depth", 10],
      ["dimension_units", "Dimensional Units", 11],
      ["hole_spacing", "Hole Spacing", 12],
      ["rack_weight", "Rack Weight", 13],
      ["weight_capacity", "Weight Capacity", 14],
      ["locationxobject", "Location", 15],
      ["x_id", "X ID", 16],
      ["x_table", "X Table", 17],
      ["roomid", "Room", 18],
      ["pos", "Pos", 19],
      ["lineupid", "lineup id", 20],
      ["workorderid", "Work Order", 21],
      ["tasklistid", "Task List Id", 22],
      ["buildingid", "Building Id", 23, { visible: false }],
      ["access_pointid", "Access Point Id", 24, { visible: false }],
      ...EXTRA_FIELDS,
      ...AUDIT_FIELDS
    ]),
    ...defs("eqp", [
      ["equipmentid", "Equipment Id", 1],
      ["equipmenttypeid", "Equpment Type", 2],
      ["name", "Name", 3],
      ["product_description", "Product Description", 4],
      ["product_number", "Product Number", 5],
      ["part_number", "Part Number", 6],
      ["manufacturer", "Manufacturer", 7],
      ["voltage", "Voltage", 8],
      ["current_amps", "Current Amps", 9],
      ["heat", "Heat", 10],
      ["weight", "Weight", 11],
      ["height", "Height", 12],
      ["type_designation", "Type Designation", 13],
      ["suffix", "Suffix", 14],
      ["asset_number", "Asset Number", 15],
      ["serial_number", "Serial Number", 16],
      ["x_id", "X ID", 17],
      ["x_table", "X Table", 18],
      ["roomid", "Room", 19],
      ["rackid", "Rack", 20],
      ["rack_unit", "rackunit", 21],
      ["orientation", "Orientation", 22],
      ["slot", "Slot", 23],
      ["installcompany", "Install Company", 24],
      ["installdate", "Install Date", 25],
      ["maintspan", "Maintspan", 26],
      ["workorderid", "Work Order", 27],
      ["tasklistid", "Task List Id", 28],
      ["stage", "Stage", 29],
      ["ip_address", "IP Address", 30],
      ["cifa_number", "CIFA Number", 31],
      ["purchase_date", "Purchase Date", 32],
      ["warranty", "Warranty", 33],
      ["warranty_expiration_date", "Warranty Expiration", 34],
      ["service_contract", "Service Contract", 35],
      ["snmp_managed", "SNMP Managed", 36],
      ["operational_gain", "Operational Gain", 37],
      ["power", "Power", 38],
      ["cost", "Cost", 39],
      ["pos", "pos", 40],
      ["access_pointid", "Access Point", 41],
      ["buildingid", "Building", 42],
      ["poleid", "Pole", 43],
      ...EXTRA_FIELDS,
      ...AUDIT_FIELDS
    ])
  ];
}

export function ispDefaultProperties({ xType, sourceId, name, parent, username, stamp, typeId }) {
  const parentType = parent.x_type || parent.xType;
  const parentSourceId = Number(parent.source_id || parent.sourceId);
  const parentName = parent.name || "";
  const parentProps = parent.properties && typeof parent.properties === "object" ? parent.properties : {};
  const xTable = parentType === "bdg" ? "building" : parentType === "ap" ? "access_point" : parentType === "pole" ? "pole" : String(parentType || "");
  const buildingId = parentType === "bdg" ? parentSourceId : Number(parentProps.buildingid || 0);
  const accessPointId = parentType === "ap" ? parentSourceId : Number(parentProps.access_pointid || 0);
  const poleId = parentType === "pole" ? parentSourceId : Number(parentProps.poleid || 0);
  const base = {
    name,
    locationxobject: parentType === "bdg" ? `BDG-${parentSourceId}` : parentName,
    x_table: xTable,
    x_id: parentSourceId || null,
    pos: null,
    ospgid: null,
    createtime: stamp,
    createuser: username,
    updatetime: stamp,
    updateuser: username
  };
  if (Number.isFinite(buildingId) && buildingId > 0) base.buildingid = buildingId;
  if (Number.isFinite(accessPointId) && accessPointId > 0) base.access_pointid = accessPointId;
  if (Number.isFinite(poleId) && poleId > 0) base.poleid = poleId;

  if (xType === "room") {
    return {
      ...base,
      roomid: sourceId,
      floor: null,
      entry_info: null,
      phone: null,
      floorid: null,
      x_id_desc: null
    };
  }
  if (xType === "floor") {
    return {
      ...base,
      floorid: sourceId
    };
  }
  if (xType === "rack") {
    return {
      ...base,
      rackid: sourceId,
      racktypeid: typeId || null,
      description: null,
      manufacturer: null,
      modelnumber: null,
      rack_unit: null,
      height: null,
      width: null,
      depth: null,
      dimension_units: null,
      hole_spacing: null,
      rack_weight: null,
      weight_capacity: null,
      roomid: null,
      lineupid: null,
      workorderid: null,
      tasklistid: null
    };
  }
  return {
    ...base,
    equipmentid: sourceId,
    equipmenttypeid: typeId || null,
    product_description: null,
    product_number: null,
    part_number: null,
    manufacturer: null,
    voltage: null,
    current_amps: null,
    heat: null,
    weight: null,
    height: null,
    type_designation: null,
    suffix: null,
    asset_number: null,
    serial_number: null,
    roomid: null,
    rackid: null,
    rack_unit: null,
    orientation: null,
    slot: null,
    installcompany: null,
    installdate: null,
    maintspan: null,
    workorderid: null,
    tasklistid: null,
    stage: null,
    ip_address: null,
    cifa_number: null,
    purchase_date: null,
    warranty: null,
    warranty_expiration_date: null,
    service_contract: null,
    snmp_managed: null,
    operational_gain: null,
    power: null,
    cost: null
  };
}

export function ispPointGeometry(parent) {
  const lng = Number(parent.centroid_lng ?? parent.centroid?.lng);
  const lat = Number(parent.centroid_lat ?? parent.centroid?.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return { type: "Point", coordinates: [lng, lat] };
}

export async function seedIspFieldDefs(pool) {
  for (const field of ispFieldDefs()) {
    await pool.query(
      `INSERT INTO field_defs (x_type, fieldname, caption, fieldorder, visible, required)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (x_type, fieldname) DO UPDATE
       SET caption = EXCLUDED.caption, fieldorder = EXCLUDED.fieldorder,
           visible = EXCLUDED.visible, required = EXCLUDED.required`,
      [field.x_type, field.fieldname, field.caption, field.fieldorder, field.visible, field.required]
    );
  }
  const roomVisible = [
    "roomid", "name", "x_table", "x_id", "floorid", "floor", "pos",
    "entry_info", "phone", "locationxobject", "createtime", "createuser",
    "updatetime", "updateuser"
  ];
  await pool.query(
    "UPDATE field_defs SET visible = false WHERE x_type = 'room' AND NOT (fieldname = ANY($1::text[]))",
    [roomVisible]
  );
  const floorVisible = ["floorid", "name", "pos", "createtime", "createuser", "updatetime", "updateuser"];
  await pool.query(
    "UPDATE field_defs SET visible = false WHERE x_type = 'floor' AND NOT (fieldname = ANY($1::text[]))",
    [floorVisible]
  );
}

export function isIspType(xType) {
  return ISP_XTYPES.includes(String(xType || ""));
}
