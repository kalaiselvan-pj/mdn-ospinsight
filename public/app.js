const DRAW_KIND = {
  bdg: "polygon", cab: "line", db: "line", pln: "line", planl: "line",
  ap: "square", sp: "square", tp: "square", pole: "point", sla: "point", planp: "point", doc: "point"
};

const PLACE_HALF_METERS = { ap: 1.94, sp: 0.95, tp: 2.48 };

const state = {
  token: sessionStorage.getItem("osp_token") || "",
  user: null,
  networks: [],
  network: null,
  fieldDefs: [],
  catalog: [],
  lookups: {},
  styles: {},
  visible: {},
  counts: [],
  bookmarks: [],
  map: null,
  boundary: null,
  layer: null,
  layerFeatures: [],
  editOverlay: null,
  shapeEdit: null,
  editingId: null,
  selectedId: null,
  drawMode: "select",
  createParent: null,
  clickMark: null,
  draft: [],
  preview: null,
  history: [],
  future: [],
  movingHistory: false,
  extraSteps: 0
};

const $ = (id) => document.getElementById(id);

function can(tab, action) {
  const row = state.user && state.user.permissions && state.user.permissions[tab];
  return Boolean(row && row[action]);
}

function isAdmin() {
  return state.user && state.user.role === "admin";
}

function applyAccess() {
  document.querySelectorAll("[data-access]").forEach((element) => {
    element.hidden = !can(element.dataset.access, "view");
  });
  const usersButton = document.querySelector('[data-panel="users"]');
  if (usersButton) usersButton.hidden = !isAdmin();
  const backendButton = document.querySelector('[data-panel="backend"]');
  if (backendButton) backendButton.hidden = !isAdmin();
  if (!isAdmin()) {
    backendButton?.classList.remove("open");
    $("backend-list")?.classList.remove("open");
  }
  const settings = document.querySelector('[data-panel="settings"]');
  const children = document.querySelectorAll('.sub[data-for="settings"] [data-access]');
  if (settings) settings.hidden = ![...children].some((element) => !element.hidden);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: state.token ? `Bearer ${state.token}` : "",
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && state.token) {
    const message = data.error || "Please sign in";
    state.token = "";
    sessionStorage.removeItem("osp_token");
    showLogin(message);
    throw new Error(message);
  }
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

function showLogin(message) {
  $("app").hidden = true;
  $("login-screen").hidden = false;
  $("login-error").textContent = message || "";
}

$("toggle-password").addEventListener("click", () => {
  const input = $("login-pass");
  const reveal = input.type === "password";
  input.type = reveal ? "text" : "password";
  const button = $("toggle-password");
  button.classList.toggle("revealed", reveal);
  button.title = reveal ? "Hide password" : "Show password";
  button.setAttribute("aria-label", button.title);
  button.innerHTML = reveal
    ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.5 6.2A11 11 0 0 1 12 6c6.5 0 10 6 10 6a18 18 0 0 1-3.8 4.4"/><path d="M6.2 6.2C3.7 7.9 2 12 2 12s3.5 7 10 7c1.6 0 3.1-.4 4.4-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>`
    : `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
});

function bytesToBase64(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

async function encryptLoginPassword(password) {
  const key = await api("/api/login/key");
  const raw = Uint8Array.from(atob(key.publicKey), (char) => char.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey("spki", raw, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const payload = new TextEncoder().encode(JSON.stringify({ password, nonce: key.nonce }));
  return {
    nonce: key.nonce,
    password: bytesToBase64(new Uint8Array(await crypto.subtle.encrypt({ name: "RSA-OAEP" }, cryptoKey, payload)))
  };
}

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("login-error").textContent = "";
  try {
    const encrypted = await encryptLoginPassword($("login-pass").value);
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ username: $("login-user").value, nonce: encrypted.nonce, password: encrypted.password })
    });
    state.token = result.token;
    sessionStorage.setItem("osp_token", result.token);
    await boot();
  } catch (error) {
    $("login-error").textContent = error.message;
  }
});

async function boot() {
  const data = await api("/api/bootstrap");
  state.user = data.user;
  state.networks = data.networks;
  state.network = data.networks[0];
  state.fieldDefs = data.fieldDefs;
  state.catalog = data.catalog;
  applyCatalogLookups(data.catalog);
  state.styles = data.defaultStyles;
  state.counts = data.counts || [];
  state.bookmarks = data.bookmarks.filter((item) => item.network_id === state.network.id);
  state.settings = data.settings || {};
  for (const key of Object.keys(data.typeLabels)) {
    if (["room", "floor", "rack", "eqp"].includes(key)) continue;
    state.visible[key] = true;
  }
  $("user-label").textContent = data.user.displayName || data.user.username;
  $("network-badge").textContent = state.network.name;
  $("login-screen").hidden = true;
  $("app").hidden = false;
  renderSidebar();
  applyAccess();
  const arrival = currentPage();
  try {
    if (arrival === "/users" && isAdmin()) await showUsers();
    else if (arrival === "/network" && can("network", "view")) showMapView();
    else if (arrival === "/reports" && can("reports", "view")) await showReports();
    else if (can("reports", "view")) await showReports();
    else if (can("users", "view")) await showUsers();
    else showMapView();
  } catch (error) {
    console.error(error);
    if (can("network", "view")) showMapView();
  }
  if (!window.google?.maps) await loadGoogle(data.googleMapsKey);
  initMap();
  if (arrival === "/log" && can("log", "view")) showLog();
  else if (arrival === "/settings" && can("preferences", "view")) showSettings();
  else if (arrival.startsWith("/backend") && isAdmin()) openBackendPage(arrival);
  replacePageUrl = false;
}

function applyCatalogLookups(catalog) {
  state.lookups = {};
  const add = (key, value, label, sort) => {
    if (!key) return;
    if (!state.lookups[key]) state.lookups[key] = [];
    state.lookups[key].push({
      value: String(value ?? ""),
      label: String(label ?? ""),
      sort: Number(sort || 0)
    });
  };
  for (const item of catalog || []) {
    if (item.category === "osp_lookup") {
      const value = item.properties && item.properties.value != null ? String(item.properties.value) : "";
      add(item.object_type, value, item.name, item.properties && item.properties.sort);
      continue;
    }
    if (item.category !== "material_type") continue;
    const spec = MATERIAL_TYPES.find((row) => row.label === item.object_type);
    if (!spec) continue;
    const value = item.properties?.xId ?? item.properties?.[spec.idField] ?? item.id;
    const list = state.lookups[spec.idField] || [];
    const next = { value: String(value), label: materialTypeLookupLabel(spec, item), sort: Number(value) || 0 };
    const index = list.findIndex((row) => row.value === next.value);
    if (index < 0) list.push(next);
    state.lookups[spec.idField] = list;
  }
  for (const list of Object.values(state.lookups)) {
    list.sort((a, b) => a.sort - b.sort || String(a.label).localeCompare(String(b.label)));
  }
}

async function refreshBackendSettings() {
  const data = await api("/api/bootstrap");
  state.fieldDefs = data.fieldDefs || state.fieldDefs;
  state.catalog = data.catalog || state.catalog;
  applyCatalogLookups(data.catalog || []);
  if (data.defaultStyles) state.styles = data.defaultStyles;
}

function loadGoogle(key) {
  return new Promise((resolve, reject) => {
    if (!key) {
      reject(new Error("Google Maps API key is missing"));
      return;
    }
    window.__ospMapReady = () => resolve();
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&callback=__ospMapReady&v=3&loading=async`;
    script.async = true;
    script.onerror = () => reject(new Error("Google Maps could not be loaded. Check the API key restrictions."));
    document.head.appendChild(script);
  });
}

const OWNERS = ["unk", "none", "Medianet"];
const STATES = ["unk", "none", "Mahchahgoalhi", "Henveyru", "Galolhu", "Maafannu", "Neighbourhood 1", "Neighbourhood 2", "Neighbourhood 3"];
const COMPANIES = ["Sunworld", "Medianet", "Ethuma Group", "none", "unk", "Star Group", "New Dropdown Item"];
const STAGES = ["pre-post", "posted", "unk"];
const PLACE = ["aerial", "underground", "buried", "ceiling", "floor", "submarine", "none", "unk"];
const UNITS = ["ft", "m"];
const CORES = ["2C", "4C", "6C", "8C", "12C", "24C", "48C", "96C", "144C"];
const MAKERS = ["Commscope", "Gemini", "Sun telecom", "unk", "Gelink"];
const FLOORS = ["unk", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "18", "19", "20", "0"];
const EXTRA_ATTRIBUTES = Array.from({ length: 36 }, (_, index) => [`ea${index + 1}`, null, true]);

const DEFAULT_TYPE_OPTIONS = {
  "Access Point Type": ["EMPTY", "144 Cabinet - 144 Cabinet - 144C", "288 Cabinet - 288 cabinet - 288C", "3M Fiber Enclosure - 3M Enclosur - 144C", "4M Fiber Enclosure - 4M Enclosure - 48C", "96 Cabinet - 96 Cabinet - 96C"],
  "Aerial Strand Type": [],
  "Building Type": ["EMPTY", "Building - Residential"],
  "Duct Bank Type": [],
  "Equipment Type": [],
  "PON Splitter Type": ["1x16 Splitter - Sun telecom", "1x2 Splitter - Sun telecom", "1x4 Splitter - Sun telecom - none", "1x8 Splitter - Sun telecom - none"],
  "Patch Type": ["12C", "24C"],
  "Plan Line Type": [],
  "Plan Point Type": [],
  "Pole Type": [],
  "Rack Type": [],
  "Span Type": ["12C- Commscope - none - 24", "12C-Sun telecom - none - 12", "144C - none - 144", "24C - none - 24", "2C - 2", "48C - none - 48", "4C - none - 4", "6C - none - 6", "8C - none - 8", "96C - 96"],
  "Splice Point Type": ["12C - Sun telecom - none", "144C - Sun telecom", "24C - Sun telecom - none", "288C - Sun telecom", "48C - Gelink - none", "4C - Sun telecom", "8C - Sun telecom - none", "96C - Sun telecom"],
  "Term Point Type": ["12C - Gelink - none", "24C - Gelink - none", "2C - Gelink", "48C - Gelink", "4C - Gelink - none", "8C - Gelink", "96C - Sun telecom", "SERVER RACK"]
};

const DEFAULT_TYPE_CURRENT = {
  "Building Type": "Building - Residential",
  "Span Type": "12C-Sun telecom - none - 12",
  "Splice Point Type": "48C - Gelink - none",
  "Term Point Type": "24C - Gelink - none"
};

const MATERIAL_TYPE_AUDIT = ["updatetime", "updateuser", "createtime", "createuser", "tasklistid"];
const MATERIAL_TYPE_NUMBERS = new Set([
  "floors", "basements", "diverse_entries", "ispviewtypeid", "voltage", "current_amps", "heat",
  "weight", "height", "power", "capacity", "power_draw", "splitter", "strands", "scalefactor",
  "cols", "rws", "pos", "paneltemplateid", "width", "depth"
]);
const MATERIAL_TYPES = [
  { key: "apt", label: "Access Point Type", idField: "access_pointtypeid", fields: ["access_pointtypeid", "name", "comments", "typesize", "typ"], selects: { typ: ["144 Cabinet", "288 cabinet", "3M Enclosure", "48C ODF", "4M Enclosure", "96 Cabinet", "aerial", "ceiling box", "handhole", "manhole", "pole box", "unk", "vault"] } },
  { key: "plnt", label: "Aerial Strand Type", idField: "pole_linetypeid", fields: ["pole_linetypeid", "name", "comments", "typ"], selects: { typ: ["New Dropdown Item"] } },
  { key: "bdgt", label: "Building Type", idField: "buildingtypeid", fields: ["buildingtypeid", "name", "comments", "floors", "basements", "diverse_entries", "typ", "ispviewtypeid"], selects: { typ: ["Residential", "Office", "Hotel", "Flats", "on-net", "off-net", "unk"] } },
  { key: "dbt", label: "Duct Bank Type", idField: "ductbanktypeid", fields: ["ductbanktypeid", "name"] },
  { key: "eqpt", label: "Equipment Type", idField: "equipmenttypeid", fields: ["equipmenttypeid", "product_description", "manufacturer", "part_number", "product_number", "voltage", "current_amps", "heat", "weight", "height", "type_designation", "power", "capacity"], selects: { manufacturer: "manufacturer" } },
  { key: "devicetype", label: "PON Splitter Type", idField: "devicetypeid", fields: ["devicetypeid", "description", "manufacturer", "model_number", "power_draw", "splitter", "power_draw_units", "capacity"], selects: { manufacturer: "manufacturer" } },
  { key: "patcht", label: "Patch Type", idField: "patchtypeid", fields: ["patchtypeid", "description", "manufacturer", "modelnumber"], selects: { manufacturer: "manufacturer" } },
  { key: "planlinetype", label: "Plan Line Type", idField: "planlinetypeid", fields: ["planlinetypeid", "name", "comments", "xtype", "designation"], selects: { xtype: "planlxtype", designation: "planlxdesignation" } },
  { key: "planpointtype", label: "Plan Point Type", idField: "planpointtypeid", fields: ["planpointtypeid", "name", "comments", "xtype", "designation"], selects: { xtype: "planpxtype", designation: "planpxdesignation" } },
  { key: "poletype", label: "Pole Type", idField: "poletypeid", fields: ["poletypeid", "name", "comments", "height", "height_units", "class", "anchor", "typ"], selects: { typ: "poletype", height_units: "units" } },
  { key: "rackt", label: "Rack Type", idField: "racktypeid", fields: ["racktypeid", "name", "description", "manufacturer", "modelnumber", "rack_unit", "height", "width", "depth", "dimension_units", "hole_spacing", "rack_weight", "weight_capacity"], selects: { manufacturer: "manufacturer" } },
  { key: "spant", label: "Span Type", idField: "spantypeid", fields: ["spantypeid", "name", "manufacturer", "model", "typ", "strands", "dielectric", "medium", "comments", "scalefactor", "colorcode"], selects: { manufacturer: "manufacturer", typ: ["Commscope", "Gemini", "Sun telecom", "unk"], dielectric: ["unk"], medium: ["unk"] } },
  { key: "spt", label: "Splice Point Type", idField: "enclosuretypeid", fields: ["enclosuretypeid", "name", "manufacturer", "casepn", "otherpn", "capacity", "numberports", "comments"], selects: { manufacturer: "manufacturer" } },
  { key: "tpt", label: "Term Point Type", idField: "fibermngrtypeid", fields: ["fibermngrtypeid", "name", "manufacturer", "model", "capacity", "cols", "rws", "pos", "paneltemplateid", "comments"], selects: { manufacturer: "manufacturer" } }
];

const ATTRIBUTE_MENU = [
  "Access Point", "Access Point Type", "Aerial Strand", "Aerial Strand Type", "Building", "Building Type",
  "Cable", "Cable Reel", "Cable Span", "Customer", "Document", "Duct Bank", "Duct Bank Type",
  "Equipment", "Equipment Type", "Floor", "Innerduct", "Line Field Note", "Link", "Microduct",
  "PON Splitter", "PON Splitter Type", "Patch", "Patch Type", "Plan Line", "Plan Line Type",
  "Plan Point", "Plan Point Type", "Point Field Note", "Pole", "Pole Attachment", "Pole Type",
  "Polygon Field Note", "Port", "Rack", "Rack Type", "Region", "Ring", "Room", "Route", "Slack",
  "Span Length", "Span Type", "Splice Point", "Splice Point Type", "Strand", "Superduct", "Task",
  "Term Point", "Term Point Type", "Work Order"
];

const TABLE_ATTRIBUTE_TYPES = {
  "Access Point": "ap",
  "Access Point Type": "apt",
  "Aerial Strand": "pln",
  "Aerial Strand Type": "plnt",
  Building: "bdg",
  "Building Type": "bdgt",
  Cable: "cab",
  "Cable Reel": "reel",
  Customer: "customer",
  Document: "doc",
  "Duct Bank": "db",
  "Duct Bank Type": "dbt",
  Equipment: "eqp",
  "Equipment Type": "eqpt",
  Floor: "floor",
  Innerduct: "id",
  "Line Field Note": "linefn",
  Link: "link",
  Microduct: "microduct",
  "PON Splitter": "dev",
  "PON Splitter Type": "devicetype",
  Patch: "patch",
  "Patch Type": "patcht",
  "Plan Line": "planl",
  "Plan Line Type": "planlinetype",
  "Plan Point": "planp",
  "Plan Point Type": "planpointtype",
  "Point Field Note": "pointfn",
  Pole: "pole",
  "Pole Attachment": "pole_attachment",
  "Pole Type": "poletype",
  "Polygon Field Note": "polygonfn",
  Port: "port",
  Rack: "rack",
  "Rack Type": "rackt",
  Region: "reg",
  Ring: "ring",
  Room: "room",
  Route: "rt",
  Slack: "sla",
  "Cable Span": "span",
  "Span Length": "spanlength",
  "Span Type": "spant",
  "Splice Point": "sp",
  "Splice Point Type": "spt",
  Strand: "str",
  Superduct: "sd",
  Task: "task",
  "Term Point": "tp",
  "Term Point Type": "tpt",
  "Work Order": "wo"
};

const THEME_MENU = [
  ["ap", "Access Point"], ["pln", "Aerial Strand"], ["bdg", "Building"], ["cab", "Cable Span"],
  ["doc", "Document"], ["db", "Ductbank"], ["planl", "Plan line"], ["planp", "Plan point"],
  ["pole", "Pole"], ["sla", "Slack"], ["sp", "Splice Point"], ["tp", "Term Point"]
];

const OSPI_PALETTE = [
  ["#fff", "#c0c0c0", "#808080", "#000", "#ff0000", "#ffff00", "#00ff00", "#00ffff"],
  ["#0000ff", "#ff00ff", "#800000", "#808000", "#008000", "#008080", "#000080", "#6f0091"],
  ["#f4cccc", "#fce5cd", "#fff2cc", "#d9ead3", "#d0e0e3", "#cfe2f3", "#d9d2e9", "#ead1dc"],
  ["#ea9999", "#f9cb9c", "#ffe599", "#b6d7a8", "#a2c4c9", "#9fc5e8", "#b4a7d6", "#d5a6bd"],
  ["#e06666", "#f6b26b", "#ffd966", "#93c47d", "#76a5af", "#6fa8dc", "#8e7cc3", "#c27ba0"],
  ["#c00", "#e69138", "#f1c232", "#6aa84f", "#45818e", "#3d85c6", "#674ea7", "#a64d79"],
  ["#900", "#b45f06", "#bf9000", "#38761d", "#134f5c", "#0b5394", "#351c75", "#741b47"],
  ["#600", "#783f04", "#7f6000", "#274e13", "#0c343d", "#073763", "#20124d", "#4c1130"]
];

const OSPI_STYLE_MENU = [
  ["ap", "Access Point", "P"],
  ["bdg", "Building", "P"],
  ["cab", "Cable", "L"],
  ["db", "Duct Bank", "L"],
  ["linefn", "Line Field Note", "L"],
  ["planl", "Plan Line", "L"],
  ["pln", "Aerial Strand", "L"],
  ["pointfn", "Point Field Note", "P"],
  ["polygonfn", "Polygon Field Note", "P"],
  ["sla", "Slack", "P"],
  ["sp", "Splice Point", "P"],
  ["tp", "Termination Point", "P"]
];

const OSPI_PATTERN_OPTIONS = [
  ["[0]", ""],
  ["[]", " _______________"],
  ["[1,5]", " ................................"],
  ["[2,5]", " __ __ __ __ __ __ __"],
  ["[5,5]", " ___ ___ ___ ___ ___"],
  ["[10,5]", " ____ ____ ____ ____"],
  ["[20,10]", " _____ _____ _____"],
  ["[30,15]", " ______  ______  ______"],
  ["[10,10]", " ____  ____  ____  ____"],
  ["[2,10]", " __  __  __  __  __  __  __"],
  ["[5,10]", "___   ___   ___   ___   ___"],
  ["[15,15]", " ____   ____   ____   ____"],
  ["[20,20]", " _____   _____   _____   "],
  ["[15,10,1,10]", " __ . __ . __ . __ . __"],
  ["[20,10,1,10]", " ___ . ___ . ___ . ___"],
  ["[20,10,5,10]", " ____ __ ____ __ ____"],
  ["[30,15,10,15]", " _____  __  _____  __"],
  ["[30,10,10,10,10,10]", "_____ __ __ _____ __ __ "]
];

const OSPI_STYLE_DEFAULTS = {
  ap: ["P", "#c0c0c0", "#000000", "2", ""],
  bdg: ["P", "#f0f0f0", "#800080", "2", ""],
  cab: ["L", "#008000", "2", ""],
  db: ["L", "#F0F0F0", "4", ""],
  linefn: ["L", "#000000", "2", ""],
  planl: ["L", "#F0F0F0", "2", ""],
  pln: ["L", "#000000", "2", ""],
  pointfn: ["P", "#008000", "#000000", "2", ""],
  polygonfn: ["P", "#008000", "#000000", "2", ""],
  sla: ["P", "#008000", "#000000", "2", ""],
  sp: ["P", "#ffff00", "#000000", "2", ""],
  tp: ["P", "#0000FF", "#000000", "2", ""]
};
const OSPI_MI_STYLE_DEFAULTS = {
  ap: ["P", "#FF0000ff", "#FF0000", "2", ""],
  bdg: ["P", "#E0E0E0ff", "#800080", "2", ""],
  cab: ["L", "#0B5394", "2", ""],
  db: ["L", "#00FFFF", "4", ""],
  planl: ["L", "#FF0000", "2", ""],
  pln: ["L", "#000000", "1", ""],
  sla: ["P", "#F1C232ff", "#000000", "1", ""],
  sp: ["P", "#FFFF00ff", "#000000", "1", ""],
  tp: ["P", "#0000FFff", "#000000", "1", "1,5"]
};

const LAYER_TITLES = {
  ap: "Access Point", pln: "Aerial Strand", bdg: "Building", cab: "Cable Span", doc: "Document",
  db: "Duct Bank", planl: "Plan Line", planp: "Plan Point", pole: "Pole", sla: "Slack",
  sp: "Splice Point", tp: "Term Point"
};

function attributeEditors() {
  const text = (name, more = false) => [name, null, more];
  const pick = (name, options, more = false) => [name, options, more];
  return {
    "Access Point": [
      pick("owner", OWNERS), text("comments"), text("street"),
      pick("city", ["Hulhumale", "Hithadhoo", "Male", "Feydhoo", "Gan", "Maradhoo", "Maradhoo Feydhoo"]),
      pick("state", STATES), text("zip"), text("addressnotes"), text("clli"), text("traffic"), text("platemarking"), text("typesize"),
      pick("placement", PLACE),
      pick("typ", ["144 Cabinet", "288 cabinet", "3M Enclosure", "48C ODF", "4M Enclosure", "96 Cabinet", "aerial", "ceiling box", "handhole", "manhole", "pole box", "unk", "vault"]),
      pick("installcompany", COMPANIES), pick("stage", STAGES), text("installdate"), text("rfiaccess")
    ],
    "Aerial Strand": [pick("length_units", UNITS), ...EXTRA_ATTRIBUTES, text("name"), pick("typ", ["New Dropdown Item"])],
    Building: [pick("Floors", FLOORS), pick("MEDIANET WIFI", ["unk", "NO", "YES"]), pick("owner", OWNERS, true), text("comments", true), text("street", true), pick("city", ["Hulhumale", "Hithadhoo", "Male", "Feydhoo", "Gan", "Maradhoo", "Maradhoo Feydhoo"], true), pick("state", STATES, true), text("addressnotes", true), pick("installcompany", COMPANIES, true), text("installdate", true), ...EXTRA_ATTRIBUTES],
    Cable: [pick("placement", PLACE), text("comments"), text("rfiaccess")],
    Customer: [text("customer"), text("contact"), text("phone"), text("comments"), text("cell"), text("pager"), ...EXTRA_ATTRIBUTES],
    Document: [text("comments"), ...EXTRA_ATTRIBUTES],
    "Duct Bank": [pick("owner", OWNERS), pick("placement", PLACE), pick("installcompany", COMPANIES), pick("stage", STAGES), text("installdate"), pick("start_depth_units", UNITS), text("start_comments"), pick("end_depth_units", UNITS), text("end_comments"), pick("length_units", UNITS), text("user1"), text("user2"), ...EXTRA_ATTRIBUTES],
    Equipment: [text("product_description"), text("part_number"), pick("manufacturer", MAKERS), text("product_number"), text("voltage"), text("current_amps"), text("heat"), text("weight"), text("height"), text("type_designation"), text("suffix"), text("asset_number"), text("serial_number"), text("rack_unit"), text("orientation"), text("slot"), text("installdate"), pick("installcompany", COMPANIES), text("maintspan"), pick("stage", STAGES), text("IP Address"), ...EXTRA_ATTRIBUTES, text("cifa_number"), text("purchase_date"), text("warranty"), text("Warranty Expiration"), text("service_contract"), text("snmp_managed"), text("operational_gain"), text("power"), text("cost"), text("pos")],
    "Plan Line": [pick("units", UNITS), text("comments"), pick("stage", STAGES), ...EXTRA_ATTRIBUTES],
    "Plan Point": [text("comments"), ...EXTRA_ATTRIBUTES, pick("stage", STAGES)],
    Pole: [pick("owner", OWNERS), text("ownerid"), text("street"), pick("city", ["Hulhumale", "Hithadhoo", "Male", "Feydhoo", "Gan", "Maradhoo", "Maradhoo Feydhoo"]), pick("state", STATES), text("zip"), text("addressnotes"), text("comments"), pick("installcompany", COMPANIES), pick("stage", STAGES), text("installdate"), text("height"), pick("height_units", UNITS), text("class"), text("anchor"), pick("designation", ["LIVE", "joint ownership", "telco", "NOT LIVE", "NONE", "power", "other", "unk"]), pick("typ", ["unk"]), text("user1"), text("user2"), text("user3"), text("user4"), ...EXTRA_ATTRIBUTES],
    Slack: [text("comments"), pick("placement", PLACE), ...EXTRA_ATTRIBUTES],
    "Cable Span": [pick("CABLE SIZE", CORES), pick("units", UNITS, true), pick("owner", OWNERS, true), pick("designated", ["backbone", "lateral", "other", "unk", "Drop Cable"], true), pick("installcompany", COMPANIES, true), pick("stage", STAGES, true), text("installdate", true), text("installcomments", true), text("comments", true)],
    "Splice Point": [pick("installcompany", COMPANIES), pick("stage", STAGES), text("installdate"), text("portsavail"), text("traysused"), text("comments"), text("splicecomments"), text("enclosurecomments"), ...EXTRA_ATTRIBUTES, text("pos"), pick("priority", ["high", "medium", "low", "unk"]), text("rfiaccess")],
    Rack: [text("description"), pick("manufacturer", MAKERS), text("modelnumber"), text("rack_unit"), text("rack_weight"), text("dimension_units"), text("height"), text("width"), text("depth"), text("weight_capacity"), text("hole_spacing"), text("lineupid"), ...EXTRA_ATTRIBUTES],
    Room: [text("floor"), text("entry_info"), text("phone")],
    "Term Point": [pick("installcompany", COMPANIES), text("installdate"), text("comments"), pick("designation", ["LIVE", "NOT LIVE", "NONE", "Orange", "Under Construction", "Godown / Shop"]), ...EXTRA_ATTRIBUTES, text("pos")]
  };
}

function renderSidebar() {
  $("network-list").innerHTML = state.networks.map((network) => `<button type="button" data-network="${network.id}">${navIcon("network")}${escapeHtml(network.name)} <span class="muted">${escapeHtml(network.designation || "")}</span></button>`).join("");
  const types = $("settings-types");
  if (types) {
    types.innerHTML = MATERIAL_TYPES.map((item) => `<button type="button" data-type-key="${item.key}">${navIcon(iconForLabel(item.label))}${escapeHtml(item.label)}</button>`).join("");
  }
  const attributes = $("backend-attributes");
  if (attributes) {
    attributes.innerHTML = ATTRIBUTE_MENU.map((name) => `<button type="button" data-attr-name="${escapeHtml(name)}">${navIcon(iconForLabel(name))}${escapeHtml(name)}</button>`).join("");
  }
  const defaults = $("backend-defaults");
  if (defaults) defaults.innerHTML = "";
  const dropdowns = $("backend-dropdowns");
  if (dropdowns) dropdowns.innerHTML = "";
  const themeButtons = THEME_MENU.map(([key, name]) => `<button type="button" data-theme-key="${escapeHtml(key)}">${navIcon(key)}${escapeHtml(name)}</button>`).join("");
  const ospiStyle = $("backend-ospi-style");
  if (ospiStyle) {
    ospiStyle.innerHTML = OSPI_STYLE_MENU.map(([key, name]) =>
      `<button type="button" data-ospi-style="${escapeHtml(key)}">${navIcon(iconForLabel(name) || key)}${escapeHtml(name)}</button>`
    ).join("");
  }
  const customStyle = $("backend-custom-style");
  if (customStyle) customStyle.innerHTML = themeButtons.replace(/data-theme-key=/g, "data-custom-style=");
  renderLegend();
}

function navIcon(kind) {
  return `<span class="mi mi-${escapeHtml(kind || "type")}"></span>`;
}

function iconForLabel(text) {
  const key = String(text || "").toLowerCase();
  if (key.includes("building") || key === "bdg") return "bdg";
  if (key.includes("span")) return "span";
  if (key.includes("cable") || key === "cab") return "cab";
  if (key.includes("access") || key === "ap") return "ap";
  if (key.includes("splice") || key === "sp") return "sp";
  if (key.includes("term") || key === "tp") return "tp";
  if (key.includes("pole")) return "pole";
  if (key.includes("slack") || key === "sla") return "sla";
  if (key.includes("duct") || key === "db") return "db";
  if (key.includes("aerial") || key.includes("strand") || key === "pln") return "pln";
  if (key.includes("plan line") || key === "planl") return "planl";
  if (key.includes("plan point") || key === "planp") return "planp";
  if (key.includes("splitter") || key.includes("equipment") || key === "eqp") return "eqp";
  if (key.includes("patch")) return "patch";
  if (key.includes("floor")) return "floor";
  if (key.includes("room")) return "room";
  if (key.includes("rack")) return "rack";
  if (key.includes("customer")) return "customer";
  if (key.includes("document") || key === "doc") return "doc";
  return "type";
}

function label(xType) {
  return ({
    bdg: "Building", cab: "Cable", ap: "Access Point", sp: "Splice Point", tp: "Termination Point",
    planl: "Plan Line", planp: "Plan Point", pole: "Pole", sla: "Slack Loop", db: "Duct Bank", pln: "Aerial Strand",
    doc: "Document", room: "Room", floor: "Floor", rack: "Rack", eqp: "Equipment"
  })[xType] || xType;
}

function displayZoom() {
  return Math.round(((state.map && state.map.getZoom()) || 0) + Math.log2(Math.max(1, extraScale())));
}

function extraScale() {
  return state.liveScale != null ? state.liveScale : (state.settledScale || 1);
}

function shapesOnScreen() {
  return false;
}

function zoomFocusPoint() {
  return state.zoomFocus || mapPixelOrigin();
}

function mapPixelOrigin() {
  const host = state.map.getDiv();
  return { x: host.clientWidth / 2, y: host.clientHeight / 2 };
}

function pixelBias() {
  if (extraScale() > 1 && state.pixelBias) return state.pixelBias;
  const projection = state.proj && state.proj.getProjection();
  const origin = mapPixelOrigin();
  if (!projection || !state.map) return state.pixelBias || { x: 0, y: 0 };
  const pixel = projection.fromLatLngToContainerPixel(state.map.getCenter());
  if (!pixel) return state.pixelBias || { x: 0, y: 0 };
  state.pixelBias = { x: pixel.x - origin.x, y: pixel.y - origin.y };
  return state.pixelBias;
}

function shapeGroupTransform(factor) {
  const focus = zoomFocusPoint();
  const origin = mapPixelOrigin();
  return `translate(${focus.x} ${focus.y}) scale(${factor}) translate(${origin.x - focus.x} ${origin.y - focus.y})`;
}

function applyTileScale(factor) {
  const mapEl = $("map");
  const gm = mapEl && mapEl.querySelector(".gm-style");
  if (!mapEl || !gm) return;
  const stray = document.getElementById("tile-zoom");
  if (stray) {
    if (gm.parentNode === stray) mapEl.insertBefore(gm, stray);
    stray.remove();
  }
  if (factor <= 1.001) {
    if (gm.dataset.zoomOn) {
      gm.style.transform = "";
      gm.style.transformOrigin = "";
      gm.style.willChange = "";
      gm.dataset.zoomOn = "";
    }
    return;
  }
  const focus = zoomFocusPoint();
  if (!gm.dataset.zoomOn) {
    gm.style.transformOrigin = "0 0";
    gm.style.transition = "none";
    gm.style.willChange = "transform";
    gm.dataset.zoomOn = "1";
  }
  gm.style.transform = `translate(${focus.x}px, ${focus.y}px) scale(${factor}) translate(${-focus.x}px, ${-focus.y}px)`;
}

function lineScale() {
  const zoom = state.map ? (state.map.getZoom() || 0) : 0;
  const drawn = state.drawnZoom == null ? zoom : state.drawnZoom;
  return Math.max(0.2, extraScale() * 2 ** (zoom - drawn));
}

function applyMarkerScale(scale) {
  const svg = document.getElementById("shape-layer");
  if (!svg) return;
  const radius = ((state.map && state.map.getZoom() >= 20) ? 6 : 4) / scale;
  if (Math.abs(Math.log2(scale) - (state.markerLog || 0)) < 0.2 && svg.dataset.extra) return;
  state.markerLog = Math.log2(scale);
  svg.querySelectorAll("circle[data-shape]").forEach((node) => node.setAttribute("r", radius.toFixed(2)));
  svg.querySelectorAll("rect[data-shape]").forEach((node) => {
    const cx = Number(node.dataset.cx);
    const cy = Number(node.dataset.cy);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    node.setAttribute("x", (cx - radius).toFixed(2));
    node.setAttribute("y", (cy - radius).toFixed(2));
    node.setAttribute("width", (radius * 2).toFixed(2));
    node.setAttribute("height", (radius * 2).toFixed(2));
  });
}

function applyExtraZoom() {
  const factor = extraScale();
  applyTileScale(factor);
  const level = $("zoom-level");
  if (level && state.map) level.textContent = String(displayZoom());
  const svg = document.getElementById("shape-layer");
  if (factor <= 1.001) {
    state.pixelBias = null;
    state.markerLog = 0;
    if (svg && svg.dataset.extra !== "1") {
      svg.dataset.extra = "1";
      svg.style.setProperty("--extra", "1");
    }
    if (state.map && !state.moveEdit?.drag && state.mapDragOff) {
      state.map.setOptions({ draggable: true });
      state.mapDragOff = false;
    }
    return;
  }
  if (state.map && !state.moveEdit?.drag && !state.mapDragOff) {
    state.map.setOptions({ draggable: false });
    state.mapDragOff = true;
  }
  const scale = lineScale();
  const mark = scale.toFixed(3);
  if (svg && svg.dataset.extra !== mark) {
    svg.dataset.extra = mark;
    svg.style.setProperty("--extra", mark);
  }
  applyMarkerScale(scale);
  const mapEl = $("map");
  if (mapEl) mapEl.style.overflow = "hidden";
}

function unscaledPixel(lat, lng) {
  const zoom = state.map.getZoom() || 0;
  const center = state.map.getCenter();
  const world = 256 * 2 ** zoom;
  const centerPoint = worldPoint(center.lat(), center.lng());
  const point = worldPoint(lat, lng);
  const origin = mapPixelOrigin();
  const bias = pixelBias();
  return [
    origin.x + bias.x + (point.x - centerPoint.x) * world,
    origin.y + bias.y + (point.y - centerPoint.y) * world
  ];
}

function latLngFromContainerPixel(x, y) {
  const extra = extraScale();
  const origin = mapPixelOrigin();
  const focus = zoomFocusPoint();
  const layoutX = focus.x + (x - focus.x) / extra;
  const layoutY = focus.y + (y - focus.y) / extra;
  const divX = layoutX - origin.x;
  const divY = layoutY - origin.y;
  const projection = state.proj && state.proj.getProjection();
  if (projection) {
    const latLng = projection.fromDivPixelToLatLng(new google.maps.Point(divX, divY));
    if (latLng) return latLng;
  }
  const zoom = state.map.getZoom() || 0;
  const center = state.map.getCenter();
  const world = 256 * 2 ** zoom || 1;
  const centerPoint = worldPoint(center.lat(), center.lng());
  const bias = state.pixelBias || { x: 0, y: 0 };
  const point = {
    x: centerPoint.x + (divX - bias.x) / world,
    y: centerPoint.y + (divY - bias.y) / world
  };
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * point.y))) * 180 / Math.PI;
  return new google.maps.LatLng(lat, point.x * 360 - 180);
}

function shiftCenterForExtraZoom(clientX, clientY, oldScale, newScale) {
  const projection = state.proj && state.proj.getProjection();
  if (!projection || clientX == null || oldScale === newScale || oldScale <= 0) return null;
  const rect = state.map.getDiv().getBoundingClientRect();
  const origin = mapPixelOrigin();
  const vx = clientX - rect.left - origin.x;
  const vy = clientY - rect.top - origin.y;
  return projection.fromDivPixelToLatLng(new google.maps.Point(vx / oldScale - vx / newScale, vy / oldScale - vy / newScale));
}

function extraLatLng(event) {
  if (!event || !event.domEvent || !state.map || extraScale() <= 1) return event.latLng;
  const rect = state.map.getDiv().getBoundingClientRect();
  return latLngFromContainerPixel(event.domEvent.clientX - rect.left, event.domEvent.clientY - rect.top);
}

let zoomAnimId = 0;
let zoomQuietTimer = 0;
function noteZoom() {
  state.zooming = true;
  state.zoomMotionUntil = performance.now() + 420;
  clearTimeout(zoomQuietTimer);
  zoomQuietTimer = setTimeout(() => {
    state.zooming = false;
    settleShapes();
    if (state.zooming) return;
    const pending = state.pendingZoomDelta || 0;
    const focus = state.pendingZoomFocus;
    state.pendingZoomDelta = 0;
    state.pendingZoomFocus = null;
    const gZoom = state.map && state.map.getZoom() || 0;
    if (pending > 0 && gZoom >= 21.99 && extraScale() <= 1.001) {
      smoothScaleTo(extraScale() * 2 ** pending, focus && focus.x, focus && focus.y);
    }
  }, 420);
}
function settleShapes() {
  if (!state.map || state.liveScale != null || state.zooming) return;
  const zoom = state.map.getZoom() || 0;
  if (zoom < 16 || !state.layerFeatures.length) return;
  if (Math.abs(zoom - Math.round(zoom)) > 0.04) {
    noteZoom();
    return;
  }
  paintSettledNetwork();
}
function finishScale(targetScale) {
  state.settledScale = targetScale <= 1.001 ? 1 : targetScale;
  state.extraSteps = Math.round(Math.log2(state.settledScale));
  state.liveScale = null;
  state.scaleTarget = null;
  state.zoomTarget = null;
  if (state.settledScale === 1) state.zoomFocus = null;
  applyExtraZoom();
  syncSpliceLabels();
}

function smoothScaleTo(targetScale, clientX, clientY) {
  targetScale = Math.max(1, Math.min(16, targetScale));
  if (clientX != null && state.zoomFocus == null) {
    const rect = state.map.getDiv().getBoundingClientRect();
    state.zoomFocus = { x: clientX - rect.left, y: clientY - rect.top };
  }
  state.scaleTarget = targetScale;
  state.zoomTarget = targetScale;
  if (state.liveScale == null) state.liveScale = extraScale();
  applyExtraZoom();
  if (zoomAnimId) return;
  const id = ++zoomAnimId;
  const tick = () => {
    if (id !== zoomAnimId) return;
    const current = state.liveScale == null ? extraScale() : state.liveScale;
    const target = state.scaleTarget == null ? current : state.scaleTarget;
    const diff = Math.log2(Math.max(target, 1.0001)) - Math.log2(Math.max(current, 1.0001));
    if (Math.abs(diff) < 0.012) {
      zoomAnimId = 0;
      finishScale(target);
      return;
    }
    const step = Math.min(Math.abs(diff), Math.max(0.04, Math.abs(diff) * 0.34));
    state.liveScale = current * 2 ** (Math.sign(diff) * step);
    applyExtraZoom();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function stepMapZoom(delta, clientX, clientY) {
  if (!state.map) return;
  const gZoom = state.map.getZoom() || 0;
  const scaled = (state.scaleTarget != null ? state.scaleTarget : extraScale()) > 1.001 || state.liveScale != null;
  if (delta > 0 && gZoom < 21.99 && !scaled) {
    state.map.setZoom(Math.min(22, gZoom + delta));
    return;
  }
  if (delta < 0 && !scaled) {
    state.map.setZoom(Math.max(3, gZoom + delta));
    return;
  }
  const current = state.scaleTarget != null ? state.scaleTarget : extraScale();
  let next = current * 2 ** delta;
  if (delta < 0 && next <= 1.04) next = 1;
  smoothScaleTo(next, clientX, clientY);
}

function panByScreen(dx, dy) {
  const projection = state.proj && state.proj.getProjection();
  if (!projection || !state.map || (!dx && !dy)) return;
  const center = state.map.getCenter();
  const pixel = projection.fromLatLngToDivPixel(center);
  if (!pixel) return;
  const scale = Math.max(extraScale(), 1);
  const next = projection.fromDivPixelToLatLng(new google.maps.Point(pixel.x - dx / scale, pixel.y - dy / scale));
  if (next) state.map.moveCamera({ center: next });
}

function blockBrowserMenu(event) {
  const main = document.querySelector("#app main");
  if (!main) return;
  const path = typeof event.composedPath === "function" ? event.composedPath() : [];
  const target = event.target;
  const inside = path.includes(main) || (target instanceof Node && main.contains(target));
  if (!inside) return;
  event.preventDefault();
}

function hookMapFrame(frame) {
  if (!frame || frame.__menuHooked) return;
  frame.__menuHooked = true;
  const attach = () => {
    try {
      const doc = frame.contentDocument;
      if (!doc || doc.__menuHooked) return;
      doc.__menuHooked = true;
      doc.addEventListener("contextmenu", (event) => event.preventDefault(), true);
      if (doc.documentElement) doc.documentElement.oncontextmenu = () => false;
    } catch (error) {
      /* A cross-origin frame cannot be blocked from here. */
    }
  };
  frame.addEventListener("load", attach);
  attach();
}

function blockMapMenu() {
  const map = $("map");
  if (!map) return;
  if (!window.__mapMenuBlocked) {
    window.__mapMenuBlocked = true;
    window.addEventListener("contextmenu", blockBrowserMenu, true);
    window.addEventListener("contextmenu", blockBrowserMenu, false);
  }
  map.querySelectorAll("iframe").forEach(hookMapFrame);
}

function initMap() {
  blockMapMenu();
  new MutationObserver(blockMapMenu).observe($("map"), { childList: true, subtree: true });
  const bounds = boundsOf(state.network.boundary);
  state.map = new google.maps.Map($("map"), {
    center: bounds ? bounds.getCenter() : { lat: 4.21, lng: 73.54 },
    zoom: 13,
    maxZoom: 22,
    minZoom: 3,
    mapTypeId: state.settings.mapType || "roadmap",
    disableDefaultUI: true,
    scaleControl: true,
    clickableIcons: false,
    gestureHandling: "greedy",
    draggableCursor: "default",
    draggingCursor: "default"
  });
  const overlay = new google.maps.OverlayView();
  overlay.onAdd = function () {};
  overlay.draw = function () {
    placeOverlays();
    if (state.zooming || state.liveScale != null) return;
    const zoom = state.map.getZoom() || 0;
    if (Math.abs(zoom - Math.round(zoom)) > 0.04) return;
    if (zoom < 16 || !state.layerFeatures.length) return;
    paintSettledNetwork();
  };
  overlay.onRemove = function () {};
  overlay.setMap(state.map);
  state.proj = overlay;
  blockMapMenu();
  if (bounds) state.map.fitBounds(bounds);
  drawBoundary();
  let loadTimer = 0;
  state.map.addListener("idle", () => {
    applyExtraZoom();
    clearTimeout(loadTimer);
    loadTimer = setTimeout(loadFeatures, 160);
    updateBoundary();
  });
  state.map.addListener("bounds_changed", () => {
    if (state.moveEdit?.drag || state.shapeEdit?.drag || state.liveScale != null) return;
    placeOverlays();
    syncSpliceLabels();
    placeShapeHandles();
    followView();
  });
  state.map.addListener("zoom_changed", () => {
    noteZoom();
    followView();
    const gZoom = state.map.getZoom() || 0;
    if ((state.settledScale || 1) > 1 && gZoom < 21.5 && state.liveScale == null) {
      state.settledScale = 1;
      state.extraSteps = 0;
      state.zoomFocus = null;
      state.scaleTarget = null;
      applyExtraZoom();
    } else if (extraScale() <= 1.001 && state.liveScale == null) {
      const level = $("zoom-level");
      if (level) level.textContent = String(Math.round(gZoom));
    } else {
      applyExtraZoom();
    }
    updateBoundary();
  });
  $("map").addEventListener("wheel", (event) => {
    const gZoom = state.map.getZoom() || 0;
    const scaled = (state.scaleTarget != null ? state.scaleTarget : extraScale()) > 1.001 || state.liveScale != null;
    const zoomSettled = Math.abs(gZoom - Math.round(gZoom)) < 0.08;
    const moving = performance.now() < (state.zoomMotionUntil || 0);
    if (event.deltaY < 0 && (gZoom < 21.99 || !zoomSettled) && !scaled) return;
    if (event.deltaY > 0 && !scaled) return;
    if (event.deltaY < 0 && moving && !scaled) {
      event.preventDefault();
      event.stopPropagation();
      const held = Math.max(-0.8, Math.min(0.8, -event.deltaY / 140));
      state.pendingZoomDelta = (state.pendingZoomDelta || 0) + held;
      state.pendingZoomFocus = { x: event.clientX, y: event.clientY };
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const notches = Math.max(-0.8, Math.min(0.8, -event.deltaY / 140));
    const current = state.scaleTarget != null ? state.scaleTarget : extraScale();
    let next = current * 2 ** notches;
    if (event.deltaY > 0 && next < 1.05) next = 1;
    smoothScaleTo(next, event.clientX, event.clientY);
  }, { capture: true, passive: false });
  $("map").addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    if (event.shiftKey && event.ctrlKey && state.drawMode === "select" && !state.moveEdit && !state.shapeEdit) {
      event.preventDefault();
      event.stopImmediatePropagation();
      beginBoxSelect(event);
      return;
    }
    if (state.shapeEdit && !state.shapeEdit.drag) {
      const at = clientToLatLng(event.clientX, event.clientY);
      const hit = hitShapePart(at.lat, at.lng);
      if (hit) {
        event.preventDefault();
        event.stopImmediatePropagation();
        startShapeDrag(hit, at);
        return;
      }
    }
    if (!state.moveEdit) return;
    const at = clientToLatLng(event.clientX, event.clientY);
    if (!hitsMoveShape(at.lat, at.lng, state.moveEdit.geometry)) return;
    event.preventDefault();
    event.stopPropagation();
    startMoveDrag(at, event.shiftKey);
  }, true);
  window.addEventListener("mousemove", (event) => {
    if (state.boxSelect) {
      moveBoxSelect(event);
      return;
    }
    if (state.shapeEdit?.drag) {
      moveShapeDrag(clientToLatLng(event.clientX, event.clientY));
      return;
    }
    if (state.moveEdit?.drag) {
      moveDrag(clientToLatLng(event.clientX, event.clientY), event.shiftKey);
      return;
    }
    if (!state.extraPan || !state.map) return;
    const dx = event.clientX - state.extraPan.x;
    const dy = event.clientY - state.extraPan.y;
    state.extraPan.x = event.clientX;
    state.extraPan.y = event.clientY;
    if (Math.hypot(event.clientX - state.extraPan.ox, event.clientY - state.extraPan.oy) > 4) state.extraPan.moved = true;
    panByScreen(dx, dy);
  });
  window.addEventListener("mouseup", (event) => {
    if (state.boxSelect) finishBoxSelect(event);
    if (state.extraPan?.moved) state.suppressMapClick = true;
    state.extraPan = null;
  });
  $("map").addEventListener("mousedown", (event) => {
    if (event.button !== 0 || extraScale() <= 1.001 || state.moveEdit?.drag || state.shapeEdit?.drag) return;
    state.extraPan = { x: event.clientX, y: event.clientY, ox: event.clientX, oy: event.clientY, moved: false };
  }, true);
  state.map.addListener("mousemove", (event) => {
    const at = extraLatLng(event);
    $("coords").textContent = `${at.lat().toFixed(6)}, ${at.lng().toFixed(6)}`;
    if (state.drawMode === "select") return;
    state.cursor = at;
    drawPreview();
    placeDrawHint(event.domEvent);
  });
  state.map.addListener("click", async (event) => {
    hideMenu();
    if (state.suppressMapClick) {
      state.suppressMapClick = false;
      return;
    }
    if (state.moveEdit?.suppressClick) {
      state.moveEdit.suppressClick = false;
      return;
    }
    const at = extraLatLng(event);
    if (state.drawMode !== "select") {
      addDraftPoint(at);
      return;
    }
    const hits = await objectsAt(at);
    if (!hits.length) return;
    state.selectedId = hits[0].id;
    refreshNetwork();
  });
  state.map.addListener("dblclick", (event) => {
    if (DRAW_KIND[state.drawMode] !== "line") return;
    event.stop();
    dropDoubleClickPoint();
    finishDraft();
  });
  $("map").addEventListener("contextmenu", (event) => {
    const edit = state.moveEdit;
    if (!edit) return;
    const at = clientToLatLng(event.clientX, event.clientY);
    if (!hitsMoveShape(at.lat, at.lng, edit.geometry)) return;
    event.preventDefault();
    openMoveMenu(event, at);
  }, true);
  state.map.addListener("rightclick", async (event) => {
    if (state.moveEdit?.menuStamp && performance.now() - state.moveEdit.menuStamp < 400) return;
    event.domEvent?.preventDefault();
    const at = extraLatLng(event);
    if (state.clickMark) {
      state.clickMark.setMap(null);
      state.clickMark = null;
    }
    let hits = state.drawMode === "select" ? await objectsAt(at) : [];
    if (state.moveEdit && event.domEvent) {
      const pointer = clientToLatLng(event.domEvent.clientX, event.domEvent.clientY);
      if (hitsMoveShape(pointer.lat, pointer.lng, state.moveEdit.geometry)) {
        hits = [state.moveEdit.feature, ...hits.filter((item) => item.id !== state.moveEdit.id)];
      }
    }
    if (state.shapeEdit && at) {
      const lat = typeof at.lat === "function" ? at.lat() : at.lat;
      const lng = typeof at.lng === "function" ? at.lng() : at.lng;
      const onShape = hitShapePart(lat, lng) || geometryContains(lng, lat, state.shapeEdit.geometry) || lineDistanceMeters(lng, lat, state.shapeEdit.geometry) <= Math.max(metersPerPixel(lat) * 12, 0.4);
      if (onShape && state.shapeEdit.feature) {
        hits = [state.shapeEdit.feature, ...hits.filter((item) => item.id !== state.shapeEdit.id)];
      }
    }
    if (hits[0]) {
      state.selectedId = preferObject(hits).id;
      refreshNetwork();
    }
    openMenu(event.domEvent, hits, at);
  });
  rememberView();
  state.map.addListener("idle", rememberView);
}

function boundsOf(geometry) {
  if (!geometry) return null;
  const bounds = new google.maps.LatLngBounds();
  let any = false;
  walkCoords(geometry.coordinates || geometry.geometries, (lng, lat) => {
    bounds.extend({ lng, lat });
    any = true;
  });
  return any ? bounds : null;
}

function walkCoords(coords, visit) {
  if (!coords) return;
  if (Array.isArray(coords) && typeof coords[0] === "number") {
    visit(coords[0], coords[1]);
    return;
  }
  if (Array.isArray(coords)) coords.forEach((part) => walkCoords(part.coordinates || part, visit));
}

function drawBoundary() {
  if (state.boundary) state.boundary.setMap(null);
  const geometry = state.network.boundary;
  if (!geometry) return;
  let paths = [];
  if (geometry.type === "Polygon") paths = ringsToPaths(geometry.coordinates);
  else if (geometry.type === "MultiPolygon") {
    paths = geometry.coordinates.map((polygon) => toLatLngs((polygon[0] || []).slice(0, -1)));
  } else return;
  if (!paths.length) return;
  state.boundary = new google.maps.Polygon({
    map: state.map,
    paths,
    strokeColor: "#1f9d45",
    strokeWeight: 2,
    fillOpacity: 0,
    clickable: false,
    zIndex: 1
  });
  updateBoundary();
}

function updateBoundary() {
  if (!state.boundary || !state.map) return;
  state.boundary.setVisible(state.map.getZoom() < 12);
}

const DRAW_RANK = { bdg: 0, db: 1, pln: 2, planl: 2, cab: 3, pole: 4, sla: 4, ap: 5, tp: 6, sp: 7, planp: 7 };
let loadSeq = 0;

async function loadFeatures() {
  if (!state.map || !state.network) return;
  if (state.zooming) {
    clearTimeout(state.loadHold);
    state.loadHold = setTimeout(loadFeatures, 180);
    return;
  }
  const bounds = state.map.getBounds();
  if (!bounds) return;
  const seq = ++loadSeq;
  const ne = bounds.getNorthEast();
  const sw = bounds.getSouthWest();
  const types = Object.entries(state.visible).filter(([, on]) => on).map(([key]) => key).join(",");
  const zoom = Math.round(state.map.getZoom());
  const countOnly = zoom < 16 ? "&countOnly=1" : "";
  try {
    const data = await api(`/api/features?networkId=${state.network.id}&west=${sw.lng()}&south=${sw.lat()}&east=${ne.lng()}&north=${ne.lat()}&zoom=${zoom}&types=${encodeURIComponent(types)}${countOnly}`);
    if (seq !== loadSeq) return;
    if (zoom < 16 && !(data.features || []).length) {
      $("scale-label").textContent = "";
      placeOverlays();
      placeShapeHandles();
      return;
    }
    const features = (data.features || []).slice().sort((a, b) => (DRAW_RANK[a.xType] ?? 4) - (DRAW_RANK[b.xType] ?? 4));
    const layerKey = features.map((feature) => `${feature.id}:${feature.name || ""}:${feature.style?.stroke || ""}:${feature.comments || ""}`).join(",");
    if (layerKey !== state.layerKey) {
      state.layerFeatures = features;
      state.layerKey = layerKey;
      state.layerStamp = (state.layerStamp || 0) + 1;
    }
    if (state.shapeEdit) {
      const editing = state.layerFeatures.find((item) => item.id === state.shapeEdit.id);
      if (editing) {
        editing.geometry = state.shapeEdit.geometry;
        state.shapeEdit.feature = editing;
      }
    }
    refreshNetwork();
    $("scale-label").textContent = zoom < 16 ? "" : `${state.layerFeatures.length} shown`;
  } catch (error) {
    if (error.message === "Please sign in") return;
    $("scale-label").textContent = "Could not load the map layer";
  }
}

function worldPoint(lat, lng) {
  const clamped = Math.max(-85, Math.min(85, lat));
  const sin = Math.sin(clamped * Math.PI / 180);
  return {
    x: (lng + 180) / 360,
    y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)
  };
}

function clearGround() {
  if (state.ground) state.ground.setMap(null);
  state.ground = null;
  state.groundBounds = null;
  state.groundZoom = null;
}

function refreshNetwork() {
  paintSettledNetwork();
}

function paintSettledNetwork() {
  const map = state.map;
  if (!map || !map.getBounds()) return;
  const zoom = map.getZoom() || 0;
  if (!state.layerFeatures.length) {
    clearGround();
    clearShapeLayer();
    clearPaneCanvas();
    state.paintMode = "";
    state.drawnZoom = null;
    state.canvasGeo = null;
    state.shapeAnchor = null;
    return;
  }
  if (state.liveScale != null) return;
  if (zoom < 16 || state.zooming) return;
  const mode = zoom >= 20 || state.layerFeatures.length <= 800 ? "vector" : "canvas";
  const sig = `${state.layerStamp || 0}:${state.selectedId || 0}:${state.editingId || 0}:${state.moveSerial || 0}`;
  const zoomed = Math.abs((state.drawnZoom ?? -1) - zoom) >= 0.05;
  if (!zoomed && state.paintMode === mode && state.paintSig === sig) return;
  clearGround();
  state.paintMode = mode;
  state.paintSig = sig;
  if (mode === "vector") {
    clearPaneCanvas();
    drawShapeLayer();
  } else {
    clearShapeLayer();
    drawPaneCanvas();
  }
}

function clearPaneCanvas() {
  const canvas = document.getElementById("shape-canvas");
  if (canvas) canvas.remove();
}

function drawPaneCanvas() {
  const panes = state.proj && state.proj.getPanes();
  const projection = state.proj && state.proj.getProjection();
  const bounds = state.map.getBounds();
  if (!panes || !projection || !bounds) return;
  let canvas = document.getElementById("shape-canvas");
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.id = "shape-canvas";
    canvas.style.cssText = "position:absolute;pointer-events:none;";
  }
  if (canvas.parentNode !== panes.overlayLayer) panes.overlayLayer.appendChild(canvas);
  const sw = projection.fromLatLngToDivPixel(bounds.getSouthWest());
  const ne = projection.fromLatLngToDivPixel(bounds.getNorthEast());
  if (!sw || !ne) return;
  const left = Math.min(sw.x, ne.x);
  const top = Math.min(sw.y, ne.y);
  const width = Math.max(1, Math.abs(ne.x - sw.x));
  const height = Math.max(1, Math.abs(ne.y - sw.y));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pxW = Math.round(width * dpr);
  const pxH = Math.round(height * dpr);
  if (canvas.width !== pxW) canvas.width = pxW;
  if (canvas.height !== pxH) canvas.height = pxH;
  canvas.style.left = `${left}px`;
  canvas.style.top = `${top}px`;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const project = (lat, lng) => {
    const point = projection.fromLatLngToDivPixel(new google.maps.LatLng(lat, lng));
    return { x: point.x - left, y: point.y - top };
  };
  for (const feature of state.layerFeatures) {
    if (!feature.geometry) continue;
    if (state.shapeEdit && feature.id === state.shapeEdit.id) {
      paintEditShape(ctx, feature, project, "rgba(255, 243, 160, 0.95)");
      continue;
    }
    if (feature.id === state.editingId && state.moveEdit) {
      paintEditShape(ctx, feature, project);
      continue;
    }
    const type = feature.geometry.type;
    if (["pole", "sla", "planp"].includes(feature.xType) && feature.centroid) paintSymbol(ctx, feature, project, 1);
    else if (type === "Point") paintSymbol(ctx, feature, project, 1);
    else if (type === "Polygon" || type === "MultiPolygon") paintPolygon(ctx, feature, project, 1);
    else if (type === "LineString" || type === "MultiLineString") paintLine(ctx, feature, project, 1);
  }
  const geoSw = bounds.getSouthWest();
  const geoNe = bounds.getNorthEast();
  state.canvasGeo = { south: geoSw.lat(), west: geoSw.lng(), north: geoNe.lat(), east: geoNe.lng() };
  state.drawnZoom = state.map.getZoom() || 0;
  state.drawnStamp = state.layerStamp || 0;
  placeOverlays();
}

const SVGNS = "http://www.w3.org/2000/svg";
function overlayGesture() {
  const panes = state.proj && state.proj.getPanes();
  const node = panes && panes.overlayLayer && panes.overlayLayer.parentElement;
  if (!node) return false;
  const transform = getComputedStyle(node).transform;
  if (!transform || transform === "none") return false;
  const parts = transform.slice(transform.indexOf("(") + 1, transform.indexOf(")")).split(",").map(Number);
  if (parts.length < 6) return false;
  return Math.abs(parts[0] - 1) > 0.001 || Math.abs(parts[3] - 1) > 0.001 || Math.abs(parts[4]) > 0.5 || Math.abs(parts[5]) > 0.5;
}

function followView() {
  state.followUntil = performance.now() + 700;
  if (state.followView) return;
  const step = (now) => {
    if (!state.moveEdit?.drag && !state.shapeEdit?.drag && state.liveScale == null) {
      placeOverlays();
      syncSpliceLabels();
    }
    placeShapeHandles();
    if (now > (state.followUntil || 0)) {
      state.followView = 0;
      return;
    }
    state.followView = requestAnimationFrame(step);
  };
  state.followView = requestAnimationFrame(step);
}

function placeOverlays() {
  const projection = state.proj && state.proj.getProjection();
  if (!projection || state.liveScale != null || overlayGesture()) return;
  const canvas = document.getElementById("shape-canvas");
  const geo = state.canvasGeo;
  if (canvas && geo) {
    const nw = projection.fromLatLngToDivPixel(new google.maps.LatLng(geo.north, geo.west));
    const se = projection.fromLatLngToDivPixel(new google.maps.LatLng(geo.south, geo.east));
    if (nw && se) {
      canvas.style.left = `${Math.min(nw.x, se.x)}px`;
      canvas.style.top = `${Math.min(nw.y, se.y)}px`;
      canvas.style.width = `${Math.abs(se.x - nw.x)}px`;
      canvas.style.height = `${Math.abs(se.y - nw.y)}px`;
    }
  }
  const svg = document.getElementById("shape-layer");
  const anchor = state.shapeAnchor;
  if (!svg || !anchor || svg.dataset.mode === "screen") return;
  const point = projection.fromLatLngToDivPixel(new google.maps.LatLng(anchor.lat, anchor.lng));
  const probe = projection.fromLatLngToDivPixel(new google.maps.LatLng(anchor.lat, anchor.lng + 0.0002));
  if (!point || !probe || !anchor.span) return;
  const span = Math.hypot(probe.x - point.x, probe.y - point.y);
  const scale = span / anchor.span;
  const moved = Math.abs(point.x - anchor.x) > 0.25 || Math.abs(point.y - anchor.y) > 0.25;
  if (!Number.isFinite(scale) || scale < 1e-8 || scale > 1e6) return;
  if (Math.abs(scale - 1) < 0.002 && !moved) {
    if (svg.style.transform) svg.style.transform = "";
  } else {
    svg.style.transformOrigin = "0 0";
    svg.style.transform = `translate(${point.x}px, ${point.y}px) scale(${scale}) translate(${-anchor.x}px, ${-anchor.y}px)`;
  }
  const extra = scale * extraScale();
  const mark = extra <= 1.001 ? "1" : extra.toFixed(3);
  if (svg.dataset.extra !== mark) {
    svg.dataset.extra = mark;
    svg.style.setProperty("--extra", mark);
  }
}

function panePoint(lat, lng) {
  const projection = state.proj && state.proj.getProjection();
  if (projection) {
    const div = projection.fromLatLngToDivPixel(new google.maps.LatLng(lat, lng));
    if (div) return [div.x, div.y];
  }
  const [x, y] = unscaledPixel(lat, lng);
  const origin = mapPixelOrigin();
  return [x - origin.x, y - origin.y];
}

function screenPoint(lat, lng) {
  const [x, y] = panePoint(lat, lng);
  const origin = mapPixelOrigin();
  const focus = zoomFocusPoint();
  const extra = extraScale();
  const layoutX = origin.x + x;
  const layoutY = origin.y + y;
  return [focus.x + (layoutX - focus.x) * extra, focus.y + (layoutY - focus.y) * extra];
}

function ensureShapeLayer() {
  const host = state.map.getDiv();
  const panes = state.proj && state.proj.getPanes();
  const onScreen = shapesOnScreen();
  const parent = onScreen || !panes ? host : panes.overlayLayer;
  let svg = $("shape-layer");
  if (!svg) {
    svg = document.createElementNS(SVGNS, "svg");
    svg.id = "shape-layer";
  }
  const mode = onScreen ? "screen" : "pane";
  if (svg.dataset.mode !== mode) {
    svg.replaceChildren();
    svg.dataset.mode = mode;
  }
  svg.style.cssText = onScreen
    ? "position:absolute;inset:0;width:100%;height:100%;z-index:2;pointer-events:none;overflow:hidden"
    : "position:absolute;left:0;top:0;overflow:visible;pointer-events:none";
  if (svg.parentNode !== parent) parent.appendChild(svg);
  if (!onScreen) return svg;
  let root = svg.querySelector("#shape-root");
  if (!root) {
    root = document.createElementNS(SVGNS, "g");
    root.id = "shape-root";
    svg.appendChild(root);
  }
  root.setAttribute("transform", shapeGroupTransform(extraScale()));
  return root;
}

function ensureLabelLayer() {
  let svg = $("label-layer");
  if (!svg) {
    svg = document.createElementNS(SVGNS, "svg");
    svg.id = "label-layer";
    state.map.getDiv().appendChild(svg);
  }
  return svg;
}

function clearShapeLayer() {
  const svg = $("shape-layer");
  if (svg) svg.replaceChildren();
  const labels = $("label-layer");
  if (labels) labels.replaceChildren();
}

function geometryScreenPath(geometry) {
  const parts = [];
  const addLine = (line, close) => {
    if (!line || line.length < 2) return;
    line.forEach((coord, index) => {
      const [x, y] = panePoint(coord[1], coord[0]);
      parts.push(`${index ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`);
    });
    if (close) parts.push("Z");
  };
  if (geometry.type === "Polygon") geometry.coordinates.forEach((ring) => addLine(ring, true));
  else if (geometry.type === "MultiPolygon") geometry.coordinates.forEach((polygon) => polygon.forEach((ring) => addLine(ring, true)));
  else if (geometry.type === "LineString") addLine(geometry.coordinates, false);
  else if (geometry.type === "MultiLineString") geometry.coordinates.forEach((line) => addLine(line, false));
  return parts.join(" ");
}

function drawShapeLayer() {
  if (!state.map) return;
  const svg = ensureShapeLayer();
  if (!svg) return;
  const labels = ensureLabelLayer();
  const nodes = new Map();
  svg.querySelectorAll("[data-shape]").forEach((node) => nodes.set(node.dataset.shape, node));
  const texts = new Map();
  svg.querySelectorAll("text[data-label]").forEach((node) => texts.set(node.dataset.label, node));
  if (labels) labels.replaceChildren();
  const seen = new Set();
  const labelSeen = new Set();
  for (const feature of state.layerFeatures) {
    if (!feature.geometry) continue;
    if (feature.geometry.type === "Point" || ["pole", "sla", "planp", "doc"].includes(feature.xType)) {
      drawPointMarker(svg, feature, seen, nodes);
      continue;
    }
    const key = `shape-${feature.id}`;
    seen.add(key);
    let path = nodes.get(key);
    if (!path || path.tagName.toLowerCase() !== "path") {
      path?.remove();
      path = document.createElementNS(SVGNS, "path");
      path.dataset.shape = key;
      path.setAttribute("stroke-linejoin", "miter");
      path.setAttribute("stroke-linecap", "butt");
      svg.appendChild(path);
      nodes.set(key, path);
    }
    const shaping = state.shapeEdit && state.shapeEdit.id === feature.id;
    const editing = shaping || (state.moveEdit && state.moveEdit.id === feature.id);
    const style = themedStyle(feature);
    const line = feature.geometry.type === "LineString" || feature.geometry.type === "MultiLineString";
    path.setAttribute("d", geometryScreenPath(feature.geometry));
    path.setAttribute("fill", line ? "none" : (shaping ? "#fff3a0" : editing ? "#ead7a8" : (style.fill || "#E0E0E0")));
    path.setAttribute("fill-opacity", line ? "0" : "1");
    path.setAttribute("stroke", editing ? "#222222" : (style.stroke || "#222222"));
    path.setAttribute("stroke-width", editing ? "1" : (line ? "1.25" : "1"));
    if (line) path.dataset.line = "1";
    else delete path.dataset.line;
    path.setAttribute("stroke-dasharray", editing ? "8 5" : (style.dash ? "10 8" : ""));
    svg.appendChild(path);
    if (feature.xType === "sp" && !editing) {
      const name = mapLabel(feature);
      if (name) {
        const textKey = `label-${feature.id}`;
        labelSeen.add(textKey);
        let text = texts.get(textKey);
        if (!text) {
          text = document.createElementNS(SVGNS, "text");
          text.dataset.label = textKey;
          text.dataset.for = key;
          text.setAttribute("text-anchor", "middle");
          text.setAttribute("dominant-baseline", "middle");
          text.setAttribute("fill", "#000000");
          text.setAttribute("font-family", "Arial, sans-serif");
          text.setAttribute("font-weight", "700");
          svg.appendChild(text);
          texts.set(textKey, text);
        }
        text.textContent = name;
        svg.appendChild(text);
      }
    }
  }
  nodes.forEach((node, key) => {
    if (!seen.has(key)) {
      node.remove();
      nodes.delete(key);
    }
  });
  texts.forEach((node, key) => {
    if (!labelSeen.has(key)) node.remove();
  });
  state.shapeByKey = nodes;
  state.drawnZoom = state.map.getZoom() || 0;
  state.drawnStamp = state.layerStamp || 0;
  const center = state.map.getCenter();
  const origin = projectionOrNull();
  let span = 1;
  if (center && origin) {
    const projection = state.proj && state.proj.getProjection();
    const probe = projection && projection.fromLatLngToDivPixel(new google.maps.LatLng(center.lat(), center.lng() + 0.0002));
    if (probe) span = Math.hypot(probe.x - origin.x, probe.y - origin.y) || 1;
  }
  state.shapeAnchor = center && origin
    ? { lat: center.lat(), lng: center.lng(), x: origin.x, y: origin.y, span }
    : null;
  const layer = document.getElementById("shape-layer");
  if (layer) {
    layer.style.transform = "";
    layer.style.setProperty("--extra", String(extraScale()));
  }
  placeOverlays();
  syncSpliceLabels();
}

function projectionOrNull() {
  const projection = state.proj && state.proj.getProjection();
  const center = state.map && state.map.getCenter();
  if (!projection || !center) return null;
  return projection.fromLatLngToDivPixel(center);
}

function drawPointMarker(svg, feature, seen, nodes) {
  const at = feature.centroid
    || (feature.geometry?.type === "Point"
      ? { lng: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1] }
      : null);
  if (!at) return;
  const [x, y] = panePoint(at.lat, at.lng);
  const key = `shape-${feature.id}`;
  seen.add(key);
  const style = themedStyle(feature);
  const zoom = state.map.getZoom() || 16;
  const radius = (zoom >= 20 ? 6 : 4) / lineScale();
  let node = nodes.get(key);
  if (feature.xType === "ap") {
    if (!node || node.tagName.toLowerCase() !== "rect") {
      node?.remove();
      node = document.createElementNS(SVGNS, "rect");
      node.dataset.shape = key;
      svg.appendChild(node);
      nodes.set(key, node);
    }
    node.dataset.cx = String(x);
    node.dataset.cy = String(y);
    node.setAttribute("x", (x - radius).toFixed(2));
    node.setAttribute("y", (y - radius).toFixed(2));
    node.setAttribute("width", String(radius * 2));
    node.setAttribute("height", String(radius * 2));
  } else {
    if (!node || node.tagName.toLowerCase() !== "circle") {
      node?.remove();
      node = document.createElementNS(SVGNS, "circle");
      node.dataset.shape = key;
      svg.appendChild(node);
      nodes.set(key, node);
    }
    node.setAttribute("cx", x.toFixed(2));
    node.setAttribute("cy", y.toFixed(2));
    node.setAttribute("r", String(radius));
  }
  node.setAttribute("fill", style.fill || "#2020FF");
  node.setAttribute("stroke", style.stroke || "#111111");
  node.setAttribute("stroke-width", "1");
  svg.appendChild(node);
}

function syncSpliceLabels() {
  const svg = document.getElementById("shape-layer");
  if (!svg) return;
  const scale = Math.max(extraScale(), 1);
  svg.querySelectorAll("text[data-for]").forEach((text) => {
    const path = state.shapeByKey && state.shapeByKey.get(text.dataset.for);
    if (!path || typeof path.getBBox !== "function") return;
    let box;
    try {
      box = path.getBBox();
    } catch (error) {
      return;
    }
    const name = text.textContent || "";
    const screenWidth = box.width * scale;
    const screenHeight = box.height * scale;
    const size = Math.min(22, Math.max(14, screenWidth / 7));
    if (screenWidth < Math.max(28, name.length * size * 0.52) || screenHeight < 12) {
      text.setAttribute("visibility", "hidden");
      return;
    }
    text.setAttribute("visibility", "visible");
    text.setAttribute("font-size", (size / scale).toFixed(2));
    text.setAttribute("x", (box.x + box.width / 2).toFixed(2));
    text.setAttribute("y", (box.y + box.height / 2).toFixed(2));
  });
}

function paintPolygon(ctx, feature, project, limit = 1) {
  const geometry = feature.geometry;
  const rings = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const style = themedStyle(feature);
  const selected = feature.id === state.selectedId;
  ctx.beginPath();
  for (const polygon of rings) {
    for (const ring of polygon) addRing(ctx, ring, project);
  }
  ctx.fillStyle = hexToRgba(style.fill || "#E0E0E0", 1);
  ctx.fill("evenodd");
  ctx.lineJoin = "miter";
  ctx.miterLimit = 2;
  ctx.lineWidth = Math.max(1.25, ((style.weight || 2) + (selected ? 1 : 0)) * Math.max(limit, 0.45));
  ctx.strokeStyle = style.stroke || "#800080";
  ctx.setLineDash(style.dash ? [10, 10] : []);
  ctx.stroke();
  ctx.lineJoin = "round";
}

function paintEditShape(ctx, feature, project, fill = "rgba(234, 215, 168, 0.95)") {
  const geometry = feature.geometry;
  if (!geometry) return;
  const rings = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  ctx.beginPath();
  if (rings.length) {
    for (const polygon of rings) {
      for (const ring of polygon) addRing(ctx, ring, project);
    }
  } else if (geometry.type === "LineString" || geometry.type === "MultiLineString") {
    const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
    for (const line of lines) addRing(ctx, line, project);
  }
  ctx.fillStyle = fill;
  if (rings.length) ctx.fill("evenodd");
  ctx.setLineDash([8, 5]);
  ctx.lineJoin = "miter";
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#222222";
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineJoin = "round";
}

function paintSymbol(ctx, feature, project, limit = 1) {
  const style = themedStyle(feature);
  const selected = feature.id === state.selectedId;
  const zoom = state.map.getZoom();
  const at = feature.centroid
    || (feature.geometry?.type === "Point"
      ? { lng: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1] }
      : null);
  if (!at) return;
  const pixel = project(at.lat, at.lng);
  const screen = feature.xType === "sp"
    ? (zoom >= 22 ? 6 : zoom >= 20 ? 5 : zoom >= 18 ? 4 : zoom >= 16 ? 3 : 2.5)
    : feature.xType === "ap"
      ? (zoom >= 22 ? 8 : zoom >= 20 ? 6 : zoom >= 18 ? 5 : 4)
      : feature.xType === "tp"
        ? (zoom >= 22 ? 6 : zoom >= 20 ? 5 : zoom >= 18 ? 4 : 3)
        : (zoom >= 22 ? 8 : zoom >= 20 ? 6 : zoom >= 18 ? 5 : 4);
  const radius = (selected ? 1.5 : 0) + screen / Math.max(limit, 0.25);
  ctx.setLineDash(style.dash ? [4, 3] : []);
  ctx.beginPath();
  if (feature.xType === "ap") {
    ctx.rect(pixel.x - radius, pixel.y - radius, radius * 2, radius * 2);
  } else if (feature.xType === "tp") {
    ctx.moveTo(pixel.x, pixel.y - radius);
    ctx.lineTo(pixel.x + radius, pixel.y);
    ctx.lineTo(pixel.x, pixel.y + radius);
    ctx.lineTo(pixel.x - radius, pixel.y);
    ctx.closePath();
  } else {
    ctx.arc(pixel.x, pixel.y, radius, 0, Math.PI * 2);
  }
  ctx.fillStyle = hexToRgba(style.fill || style.stroke || "#FFFF00", 1);
  ctx.fill();
  ctx.lineWidth = selected ? 2 : 1;
  ctx.strokeStyle = style.stroke || "#000000";
  ctx.stroke();
  ctx.setLineDash([]);
}

function paintLine(ctx, feature, project, limit = 1) {
  const geometry = feature.geometry;
  const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
  const style = themedStyle(feature);
  const selected = feature.id === state.selectedId;
  ctx.beginPath();
  for (const line of lines) addRing(ctx, line, project);
  ctx.lineWidth = Math.max(1.2, ((style.weight || 2) + (selected ? 1 : 0)) * Math.max(limit, 0.45));
  ctx.strokeStyle = style.stroke || "#008000";
  ctx.setLineDash(style.dash ? [10, 10] : []);
  ctx.stroke();
}

function addRing(ctx, ring, project) {
  if (!ring || ring.length < 2) return;
  for (let i = 0; i < ring.length; i += 1) {
    const point = project(ring[i][1], ring[i][0]);
    if (i === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
}

function mapLabel(feature) {
  return String(feature.name || "").replace(/\s+/g, " ").trim();
}

function isFdcLabel(feature) {
  if (feature.xType !== "ap" && feature.xType !== "sp") return false;
  const text = mapLabel(feature);
  if (!text || /^\d+$/.test(text) || /\bsegment\b/i.test(text)) return false;
  return /FDC|HML/i.test(text);
}

function labelMeters(a, b) {
  const cos = Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot((a.lng - b.lng) * 111320 * cos, (a.lat - b.lat) * 110540);
}

function geometryPixelBox(geometry, project) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let any = false;
  walkCoords(geometry.coordinates, (lng, lat) => {
    const pixel = project(lat, lng);
    minX = Math.min(minX, pixel.x);
    maxX = Math.max(maxX, pixel.x);
    minY = Math.min(minY, pixel.y);
    maxY = Math.max(maxY, pixel.y);
    any = true;
  });
  if (!any) return null;
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, width: maxX - minX, height: maxY - minY };
}

function paintSpliceLabels(ctx, project) {
  ctx.font = "bold 15px Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.setLineDash([]);
  ctx.fillStyle = "#000000";
  for (const feature of state.layerFeatures) {
    if (feature.xType !== "sp" || feature.id === state.editingId) continue;
    const text = mapLabel(feature);
    const box = geometryPixelBox(feature.geometry, project);
    if (!text || !box) continue;
    if (box.width < ctx.measureText(text).width + 18) continue;
    ctx.fillText(text, box.cx, box.cy);
  }
}

function paintLabels(ctx, project, zoom) {
  const size = zoom >= 20 ? 16 : 12;
  ctx.font = `bold ${size}px Arial`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.setLineDash([]);
  ctx.lineJoin = "round";
  const labels = [];
  for (const feature of state.layerFeatures) {
    if (!isFdcLabel(feature)) continue;
    const text = mapLabel(feature);
    const at = feature.centroid
      || (feature.geometry?.type === "Point"
        ? { lng: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1] }
        : null);
    if (!at) continue;
    labels.push({ text, at, ap: feature.xType === "ap" });
  }
  labels.sort((a, b) => Number(b.ap) - Number(a.ap));
  const drawn = [];
  for (const label of labels) {
    const key = label.text.toLowerCase();
    if (drawn.some((item) => item.key === key && labelMeters(item.at, label.at) < 6)) continue;
    drawn.push({ key, at: label.at });
    const pixel = project(label.at.lat, label.at.lng);
    ctx.lineWidth = zoom >= 20 ? 5 : 4;
    ctx.strokeStyle = "#ffffff";
    ctx.strokeText(label.text, pixel.x, pixel.y);
    ctx.fillStyle = "#000000";
    ctx.fillText(label.text, pixel.x, pixel.y);
  }
}

function hexToRgba(hex, alpha) {
  const raw = String(hex || "#E0E0E0").replace("#", "");
  const full = raw.length === 3 ? raw.split("").map((part) => part + part).join("") : raw;
  const value = Number.parseInt(full, 16);
  if (!Number.isFinite(value)) return `rgba(224,224,224,${alpha})`;
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`;
}

function hitFeature(latLng) {
  return hitFeatures(latLng)[0] || null;
}

function pointMeters(lng, lat, lng2, lat2) {
  const cos = Math.cos(lat * Math.PI / 180);
  return Math.hypot((lng - lng2) * 111320 * cos, (lat - lat2) * 110540);
}

function polygonAreaMeters(geometry, lat) {
  const rings = geometry.type === "Polygon"
    ? [geometry.coordinates?.[0]]
    : (geometry.coordinates || []).map((polygon) => polygon[0]);
  let best = Infinity;
  for (const ring of rings) {
    if (!ring || ring.length < 3) continue;
    const cos = Math.cos(lat * Math.PI / 180);
    let sum = 0;
    for (let i = 0; i < ring.length - 1; i += 1) {
      const x1 = ring[i][0] * 111320 * cos;
      const y1 = ring[i][1] * 110540;
      const x2 = ring[i + 1][0] * 111320 * cos;
      const y2 = ring[i + 1][1] * 110540;
      sum += x1 * y2 - x2 * y1;
    }
    best = Math.min(best, Math.abs(sum) / 2);
  }
  return best;
}

function hitFeatures(latLng) {
  const lat = latLng.lat();
  const lng = latLng.lng();
  const pixel = metersPerPixel(lat) / extraScale();
  const lineReach = Math.max(pixel * 8, 0.04);
  const lineSlop = pixel * 3;
  const areas = [];
  const lines = [];
  const points = [];
  for (const feature of state.layerFeatures) {
    if (state.visible[feature.xType] === false) continue;
    const geometry = feature.geometry;
    if (!geometry) continue;
    if (geometry.type === "Polygon" || geometry.type === "MultiPolygon") {
      if (geometryContains(lng, lat, geometry)) areas.push({ feature, area: polygonAreaMeters(geometry, lat) });
    } else if (geometry.type === "LineString" || geometry.type === "MultiLineString") {
      const dist = lineDistanceMeters(lng, lat, geometry);
      if (dist <= lineReach) lines.push({ feature, dist });
    } else if (geometry.type === "Point") {
      const [x, y] = geometry.coordinates || [];
      const dist = pointMeters(lng, lat, x, y);
      if (dist <= Math.max(pixel * 8, 0.05)) points.push({ feature, dist });
    }
  }
  const symbols = areas.filter((item) => ["sp", "ap", "tp"].includes(item.feature.xType) && item.area <= 40);
  if (symbols.length) {
    const order = { sp: 0, tp: 1, ap: 2 };
    symbols.sort((a, b) => a.area - b.area || (order[a.feature.xType] ?? 9) - (order[b.feature.xType] ?? 9));
    const smallest = symbols[0].area;
    const tied = symbols.filter((item) => item.area <= Math.max(smallest * 1.25, smallest + 0.5));
    tied.sort((a, b) => (order[a.feature.xType] ?? 9) - (order[b.feature.xType] ?? 9));
    return [tied[0].feature];
  }
  if (lines.length) {
    const nearest = Math.min(...lines.map((item) => item.dist));
    return lines
      .filter((item) => item.dist <= nearest + lineSlop)
      .sort((a, b) => a.dist - b.dist || String(a.feature.name).localeCompare(String(b.feature.name)))
      .map((item) => item.feature);
  }
  if (areas.length) {
    areas.sort((a, b) => a.area - b.area);
    return [areas[0].feature];
  }
  points.sort((a, b) => a.dist - b.dist);
  return points.length ? [points[0].feature] : [];
}

async function objectsAt(latLng) {
  const local = hitFeatures(latLng);
  if (local.length || state.layerFeatures.length) return local;
  try {
    const threshold = Math.max(metersPerPixel(latLng.lat()) * 4, 0.4);
    const remote = await api(`/api/identify?networkId=${state.network.id}&lng=${latLng.lng()}&lat=${latLng.lat()}&threshold=${threshold}`);
    return remote.filter((item) => state.visible[item.xType] !== false);
  } catch (error) {
    if (error.message === "Please sign in") throw error;
    return [];
  }
}

function swatch(feature) {
  const style = themedStyle(feature);
  const color = style.fill || style.stroke || "#6fbe44";
  return `<i class="swatch" style="background:${escapeHtml(color)};border-color:${escapeHtml(style.stroke || color)}"></i>`;
}

function geometryContains(lng, lat, geometry) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.some((polygon) => pointInRing(lng, lat, polygon[0]));
}

function pointInRing(lng, lat, ring) {
  if (!ring || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
  }
  return inside;
}

function lineDistanceMeters(lng, lat, geometry) {
  const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
  let best = Infinity;
  const cos = Math.cos(lat * Math.PI / 180);
  const px = lng * 111320 * cos;
  const py = lat * 110540;
  for (const line of lines) {
    for (let i = 1; i < line.length; i += 1) {
      const ax = line[i - 1][0] * 111320 * cos;
      const ay = line[i - 1][1] * 110540;
      const bx = line[i][0] * 111320 * cos;
      const by = line[i][1] * 110540;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      let t = ((px - ax) * dx + (py - ay) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
    }
  }
  return best;
}

const TP_DESIGNATION_COLOR = {
  LIVE: "#00FF00",
  "NOT LIVE": "#0000FF",
  NONE: "#0000FF",
  Orange: "#E69138",
  "Under Construction": "#808080",
  "Godown / Shop": "#808080"
};

function terminationColor(feature) {
  const designation = String(feature.designation ?? feature.properties?.designation ?? "").trim();
  if (Object.prototype.hasOwnProperty.call(TP_DESIGNATION_COLOR, designation)) return TP_DESIGNATION_COLOR[designation];
  const stored = feature.style || {};
  if (stored.fill && stored.kind !== "line") return stored.fill;
  return "#0000FF";
}

const CABLE_CORE_COLOR = {
  "2C": "#F1C232",
  "4C": "#800000",
  "6C": "#FF00FF",
  "8C": "#008000",
  "12C": "#0B5394",
  "24C": "#E69138",
  "48C": "#FF0000",
  "96C": "#0000FF",
  "144C": "#00FF00"
};

function cableCoreColor(comments) {
  const text = String(comments || "").trim();
  if (!text) return "";
  const exact = text.match(/^(\d+)\s*C$/i);
  const keys = [];
  const add = (value) => {
    const key = `${value}C`;
    if (CABLE_CORE_COLOR[key] && !keys.includes(key)) keys.push(key);
  };
  if (exact) add(exact[1]);
  else {
    for (const match of text.matchAll(/(\d+)\s*C\b/gi)) add(match[1]);
  }
  return keys.length === 1 ? CABLE_CORE_COLOR[keys[0]] : "";
}

function designatedCableColor(designated, comments) {
  const value = String(designated || "").trim();
  if (/^drop cable$/i.test(value)) return "#32FEFE";
  if (/^backbone$/i.test(value)) return cableCoreColor(comments) || CABLE_CORE_COLOR["12C"];
  return "";
}

function themedStyle(feature) {
  const theme = state.settings.themes && state.settings.themes[feature.xType];
  const fallback = state.styles[feature.xType] || { stroke: "#2020FF", fill: "#2020FF", weight: 2 };
  const stored = feature.style || {};
  let style = { ...fallback, ...stored };
  if (theme && theme.enabled) style = { ...style, ...theme };
  if (["bdg", "ap", "sp", "tp"].includes(feature.xType) && !stored.fill) {
    style.fill = fallback.fill;
    style.kind = "polygon";
  }
  if (feature.xType === "bdg") {
    style.fill = stored.fill || "#E0E0E0";
    style.stroke = stored.stroke || "#800080";
    style.weight = stored.weight || 2;
  }
  if (feature.xType === "ap") {
    style.fill = stored.fill && stored.kind !== "line" ? stored.fill : (fallback.fill || "#701C00");
    style.stroke = stored.stroke && stored.kind !== "line" ? stored.stroke : (style.fill || "#701C00");
    style.weight = 2;
  }
  if (feature.xType === "sp") {
    style.fill = "#FFFF00";
    style.stroke = "#000000";
    style.weight = 1;
  }
  if (feature.xType === "tp") {
    style.fill = terminationColor(feature);
    style.stroke = stored.stroke || "#000000";
    style.weight = 1;
  }
  if (feature.xType === "cab") {
    const designatedStroke = designatedCableColor(feature.designated, feature.comments);
    if (designatedStroke) style.stroke = designatedStroke;
    else if (feature.comments != null) {
      const core = cableCoreColor(feature.comments);
      if (core) style.stroke = core;
      else {
        const current = String(style.stroke || "").toUpperCase();
        const coreStroke = Object.values(CABLE_CORE_COLOR).some((item) => item.toUpperCase() === current);
        if (coreStroke && current !== "#008000") style.stroke = "#008000";
      }
    }
  }
  return style;
}

function geometryToOverlay(geometry, style, selected, simplified) {
  const weight = (style.weight || 2) + (selected ? 2 : 0);
  if (!geometry) return null;
  if (geometry.type === "Point" || simplified) {
    const [lng, lat] = geometry.type === "Point" ? geometry.coordinates : [geometry.coordinates[0], geometry.coordinates[1]];
    return new google.maps.Marker({
      position: { lng, lat },
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: selected ? 7 : (state.map.getZoom() < 15 ? 2 : 4),
        fillColor: style.fill || style.stroke || "#245",
        fillOpacity: 1,
        strokeColor: style.stroke || "#111",
        strokeWeight: 1
      }
    });
  }
  if (geometry.type === "LineString" || geometry.type === "MultiLineString") {
    const path = geometry.type === "LineString" ? toLatLngs(geometry.coordinates) : geometry.coordinates.flatMap(toLatLngs);
    return new google.maps.Polyline({
      path,
      strokeColor: style.stroke || "#0B5394",
      strokeWeight: weight,
      strokeOpacity: 1,
      icons: style.dash ? [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 1, scale: 3 }, offset: "0", repeat: "12px" }] : undefined,
      zIndex: 3
    });
  }
  if (geometry.type === "Polygon") {
    return new google.maps.Polygon({
      paths: ringsToPaths(geometry.coordinates),
      strokeColor: style.stroke || "#800080",
      strokeWeight: weight,
      fillColor: style.fill || "#E0E0E0",
      fillOpacity: selected ? 0.72 : 0.55,
      zIndex: 2
    });
  }
  if (geometry.type === "MultiPolygon") {
    return new google.maps.Polygon({
      paths: geometry.coordinates.flatMap(ringsToPaths),
      strokeColor: style.stroke || "#800080",
      strokeWeight: weight,
      fillColor: style.fill || "#E0E0E0",
      fillOpacity: 0.55,
      zIndex: 2
    });
  }
  return null;
}

function toLatLngs(line) {
  return line.map(([lng, lat]) => ({ lng, lat }));
}

function ringsToPaths(rings) {
  return rings.map((ring) => toLatLngs(ring.slice(0, -1)));
}

function selectFeature(id) {
  state.selectedId = id;
  refreshNetwork();
}

function hideMenu() { $("context-menu").hidden = true; }

function placeContextPanels() {
  const menu = $("context-menu");
  if (!menu || menu.hidden) return;
  const host = document.querySelector("main").getBoundingClientRect();
  const margin = 8;
  const box = menu.getBoundingClientRect();
  if (box.bottom > host.bottom - margin) {
    menu.style.top = `${Math.max(margin, (parseFloat(menu.style.top) || 0) - (box.bottom - (host.bottom - margin)))}px`;
  }
  if (menu.getBoundingClientRect().top < host.top + margin) menu.style.top = `${margin}px`;
  const side = menu.getBoundingClientRect();
  if (side.right > host.right - margin) {
    menu.style.left = `${Math.max(margin, (parseFloat(menu.style.left) || 0) - (side.right - (host.right - margin)))}px`;
  }
  if (menu.getBoundingClientRect().left < host.left + margin) menu.style.left = `${margin}px`;
  menu.querySelectorAll(".ctx-sub").forEach((panel) => {
    panel.style.top = "";
    panel.style.maxHeight = "";
  });
  menu.querySelectorAll(".ctx-sub").forEach((panel) => {
    if (getComputedStyle(panel).display === "none") return;
    const nested = Boolean(panel.querySelector(":scope > .ctx-subwrap"));
    const roomBottom = host.bottom - margin;
    const roomTop = host.top + margin;
    let rect = panel.getBoundingClientRect();
    if (rect.bottom > roomBottom) {
      const shift = rect.bottom - roomBottom;
      if (!nested && rect.top - shift < roomTop) {
        panel.style.top = `${roomTop - rect.top}px`;
        panel.style.maxHeight = `${Math.max(140, roomBottom - roomTop)}px`;
      } else {
        panel.style.top = `${-shift}px`;
      }
    }
    rect = panel.getBoundingClientRect();
    if (rect.top < roomTop) panel.style.top = `${(parseFloat(panel.style.top) || 0) + (roomTop - rect.top)}px`;
    rect = panel.getBoundingClientRect();
    if (!nested && rect.bottom > roomBottom) panel.style.maxHeight = `${Math.max(140, roomBottom - rect.top)}px`;
    rect = panel.getBoundingClientRect();
    if (rect.left < host.left + margin || rect.right > host.right - margin) {
      const shift = rect.left < host.left + margin ? (host.left + margin) - rect.left : (host.right - margin) - rect.right;
      panel.style.right = "auto";
      panel.style.left = `${panel.offsetLeft + shift}px`;
    }
  });
}

function preferObject(hits) {
  return hits[0];
}

function menuIcon(xType) {
  const file = {
    cab: "span",
    sla: "sla",
    sp: "sp",
    tp: "tp",
    ap: "ap",
    bdg: "bdg",
    db: "db",
    pln: "pln",
    pole: "pole",
    planl: "planl",
    planp: "planp",
    doc: "doc",
    room: "room",
    floor: "floor",
    rack: "rack",
    eqp: "eqp"
  }[xType] || "doc";
  return `<span class="mi-obj"><img src="/icons/${file}.png" alt="" width="16" height="16"></span>`;
}

function objectIcon(xType) {
  return menuIcon(xType);
}

function objectLabel(feature) {
  return feature.name || `${feature.typeLabel || label(feature.xType)} ${feature.sourceId || ""}`;
}

function markClick(latLng) {
  if (state.clickMark) state.clickMark.setMap(null);
  if (!latLng || !state.map) return;
  state.clickMark = new google.maps.Circle({
    map: state.map,
    center: latLng,
    radius: 7,
    strokeColor: "#FFFF00",
    strokeWeight: 3,
    fillColor: "#FFFF00",
    fillOpacity: 0.28,
    clickable: false,
    zIndex: 40
  });
}

function dropPin(position) {
  if (!position || position.lat == null || position.lng == null || !state.map) return;
  const at = { lat: Number(position.lat), lng: Number(position.lng) };
  if (!Number.isFinite(at.lat) || !Number.isFinite(at.lng)) return;
  if (!state.foundPin) {
    state.foundPin = new google.maps.Marker({
      map: state.map,
      position: at,
      clickable: false,
      zIndex: 80,
      title: "Found location"
    });
  } else {
    state.foundPin.setPosition(at);
    state.foundPin.setMap(state.map);
  }
}

function openMenu(event, hits, latLng) {
  const host = document.querySelector("main").getBoundingClientRect();
  const menu = $("context-menu");
  const x = event?.clientX ? event.clientX - host.left : 80;
  const y = event?.clientY ? event.clientY - host.top : 80;
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  const features = Array.isArray(hits) ? hits : hits ? [hits] : [];
  const actions = new Map();
  let actionId = 0;
  const bind = (fn) => {
    actionId += 1;
    const key = String(actionId);
    actions.set(key, fn);
    return key;
  };
  const html = [];
  const editingHit = state.moveEdit && features.some((item) => item.id === state.moveEdit.id);
  html.push(`<div class="ctx-section">${editingHit ? "Map Objects in Edit" : "Map Objects"}</div>`);
  if (editingHit) {
    html.push(`<button type="button" data-act="${bind(() => saveMoveEdit())}">Save</button>`);
    html.push(`<button type="button" data-act="${bind(() => cancelMoveEdit())}">Cancel</button>`);
  }
  if (features.length) {
    features.forEach((item, index) => {
      const sub = objectSubmenu(item, features, latLng, bind);
      html.push(sub
        ? `<div class="ctx-subwrap">
        <button type="button" class="ctx-object${index === 0 ? " active" : ""}">${objectIcon(item.xType)}${escapeHtml(objectLabel(item))}</button>
        <div class="ctx-sub">${sub}</div>
      </div>`
        : `<button type="button" class="ctx-object">${objectIcon(item.xType)}${escapeHtml(objectLabel(item))}</button>`);
    });
  } else {
    html.push(`<div class="muted ctx-empty">No map object at this point</div>`);
  }
  html.push(`<div class="ctx-section">Map</div>`);
  const newObject = (xType, text) => `<button type="button" data-act="${bind(() => startDraw(xType, latLng))}">${menuIcon(xType)}${text}</button>`;
  if (can("network", "create")) html.push(submenu("New Map Object", [
    newObject("cab", "Cable Span"),
    newObject("sla", "Slack Loop"),
    newObject("sp", "Splice Point"),
    newObject("tp", "Termination Point"),
    `<hr class="ctx-sep">`,
    newObject("ap", "Access Point"),
    newObject("bdg", "Building"),
    newObject("db", "Duct Bank"),
    `<hr class="ctx-sep">`,
    newObject("pln", "Aerial Strand"),
    newObject("pole", "Pole"),
    `<hr class="ctx-sep">`,
    newObject("planl", "Plan Line"),
    newObject("planp", "Plan Point"),
    `<hr class="ctx-sep">`,
    newObject("doc", "Document")
  ].join("")));
  html.push(`<button type="button" data-act="${bind(() => geocodePoint(latLng))}">Reverse Geocode</button>`);
  menu.innerHTML = html.join("");
  menu.hidden = false;
  menu.style.zIndex = String(windowZ + 1);
  const openLeft = x + 520 > host.width;
  menu.querySelectorAll(".ctx-subwrap").forEach((wrap) => wrap.classList.toggle("open-left", openLeft));
  const rows = [...menu.querySelectorAll(":scope > .ctx-subwrap")];
  const activate = (wrap) => rows.forEach((row) => row.classList.toggle("open", row === wrap));
  rows.forEach((wrap) => wrap.addEventListener("mouseenter", () => activate(wrap)));
  const firstObject = rows.find((row) => row.querySelector(":scope > .ctx-object"));
  if (firstObject) firstObject.classList.add("open");
  menu.querySelectorAll(".ctx-subwrap").forEach((wrap) => {
    wrap.addEventListener("mouseenter", () => placeContextPanels());
  });
  placeContextPanels();
  menu.querySelectorAll("[data-act]").forEach((button) => {
    button.addEventListener("pointerdown", (clickEvent) => {
      if (clickEvent.button !== 0) return;
      clickEvent.preventDefault();
      clickEvent.stopPropagation();
      hideMenu();
      actions.get(button.dataset.act)?.();
    });
  });
}

function submenu(title, innerHtml) {
  return `<div class="ctx-subwrap"><button type="button" class="ctx-parent">${escapeHtml(title)}<span class="ctx-caret">▸</span></button><div class="ctx-sub">${innerHtml}</div></div>`;
}

function menuGroup(items) {
  return items.map((item) => {
    if (item === "sep") return `<hr class="ctx-sep">`;
    if (item.sub) return submenu(item.label, menuGroup(item.sub));
    return `<button type="button" data-act="${item.act}">${escapeHtml(item.label)}</button>`;
  }).join("");
}

function cableObjectMenu(feature, latLng, bind) {
  const spanId = feature.spanId || "";
  const locateId = feature.locateId || "";
  const cableId = feature.cableId || feature.sourceId || "";
  const spanTitle = locateId && spanId ? `${locateId} (${spanId})` : (spanId ? String(spanId) : "Span");
  const allow = (items) => menuGroup(items.filter((item) => menuAllowed(item)).filter(collapseMenu));
  const spanMenu = allow([
    { label: "Show on Map", act: bind(() => showOnMap(feature.id)) },
    "sep",
    { label: "Attributes", act: bind(() => openCableDetail(feature.id, "span")) },
    { label: "Relations", act: bind(() => openCableDetail(feature.id, "relations")) },
    { label: "Files", act: bind(() => openFiles(feature.id)) },
    "sep",
    { label: "Add to Active Work Order", act: bind(() => addWorkOrder(feature)) },
    "sep",
    { label: "Leased Editor", act: bind(() => openCableDetail(feature.id, "leased")) },
    { label: "Spanlength Detail", act: bind(() => openCableDetail(feature.id, "length")) },
    { label: "Strand List", act: bind(() => openCableDetail(feature.id, "strands")) },
    { label: "Taper Report", act: bind(() => openCableDetail(feature.id, "taper")) },
    "sep",
    { label: "Delete", act: bind(() => removeFeature(feature.id)) }
  ]);
  const segmentMenu = allow([
    { label: "Show on Map", act: bind(() => showOnMap(feature.id)) },
    "sep",
    { label: "Attributes", act: bind(() => openCableDetail(feature.id, "cable")) },
    "sep",
    { label: "Edit Shape", act: bind(() => editShape(feature.id)) },
    { label: "Edit Style", act: bind(() => editFeatureStyle(feature.id)) },
    "sep",
    { label: "Insert Slack Loop", act: bind(() => addLinked(feature, "sla", latLng)) },
    { label: "Insert Splice Point", act: bind(() => addLinked(feature, "sp", latLng)) }
  ]);
  return `${submenu(spanTitle, spanMenu)}${submenu(`Segment ${cableId}`, segmentMenu)}`;
}

function objectSubmenu(feature, stack, latLng, bind) {
  if (state.moveEdit && state.moveEdit.id === feature.id) return "";
  if (state.shapeEdit && state.shapeEdit.id === feature.id) {
    return menuGroup([
      { label: "Save", act: bind(() => saveShapeEdit()) },
      { label: "Reset", act: bind(() => resetShapeEdit()) },
      { label: "Cancel", act: bind(() => cancelShapeEdit()) }
    ]);
  }
  if (feature.xType === "cab") return cableObjectMenu(feature, latLng, bind);
  if (["room", "floor", "rack", "eqp"].includes(feature.xType)) {
    return menuGroup([
      { label: "Attributes", act: bind(() => openFeature(feature.id, true, stack, "attributes")) },
      { label: "Relations", act: bind(() => openFeature(feature.id, false, stack, "related")) },
      { label: "Files", act: bind(() => openFiles(feature.id)) },
      "sep",
      { label: "Delete", act: bind(() => removeFeature(feature.id)) }
    ].filter((item) => menuAllowed(item)).filter(collapseMenu));
  }
  const typeName = feature.typeLabel || label(feature.xType);
  const rows = [
    { label: "Show on Map", act: bind(() => showOnMap(feature.id)) },
    "sep",
    { label: "Attributes", act: bind(() => openFeature(feature.id, true, stack, "attributes")) },
    { label: "Relations", act: bind(() => openFeature(feature.id, false, stack, "related")) },
    { label: "Files", act: bind(() => openFiles(feature.id)) },
    "sep",
    { label: "Add to Active Work Order", act: bind(() => addWorkOrder(feature)) }
  ];
  if (feature.xType === "tp") {
    rows.splice(6, 0,
      { label: "Splice Key Diagram", act: bind(() => openSpliceView(feature.id, "diagram")) },
      { label: "Splice Key Editor", act: bind(() => openSpliceView(feature.id, "editor")) },
      { label: "Splice Spreadsheet", act: bind(() => openSpliceView(feature.id, "sheet")) },
      "sep",
      { label: "Port List", act: bind(() => openFeature(feature.id, true, stack, "attributes")) },
      "sep",
      { label: "Patch Editor", act: bind(() => openPatchEditor(feature)) },
      { label: "Termination Editor", act: bind(() => openTerminationEditor(feature.id)) },
      "sep"
    );
  } else if (["sp", "ap"].includes(feature.xType)) {
    rows.splice(6, 0,
      { label: "Splice Key Diagram", act: bind(() => openSpliceView(feature.id, "diagram")) },
      { label: "Splice Key Editor", act: bind(() => openSpliceView(feature.id, "editor")) },
      { label: "Splice List", act: bind(() => openSpliceView(feature.id, "list")) },
      { label: "Splice Spreadsheet", act: bind(() => openSpliceView(feature.id, "sheet")) },
      "sep"
    );
  }
  if (feature.xType === "bdg") {
    return menuGroup([
      { label: "Show on Map", act: bind(() => showOnMap(feature.id)) },
      "sep",
      { label: "Attributes", act: bind(() => openFeature(feature.id, true, stack, "attributes")) },
      { label: "Relations", act: bind(() => openFeature(feature.id, false, stack, "related")) },
      { label: "Files", act: bind(() => openFiles(feature.id)) },
      "sep",
      { label: "Add to Active Work Order", act: bind(() => addWorkOrder(feature)) },
      "sep",
      { label: "ISP View", act: bind(() => openIspView(feature)) },
      "sep",
      { label: "Patch Editor", act: bind(() => openPatchEditor(feature)) },
      "sep",
      { label: "Edit Shape", act: bind(() => editShape(feature.id)) },
      { label: "Edit Style", act: bind(() => editFeatureStyle(feature.id)) },
      { label: "Move or Resize", act: bind(() => beginMoveResize(feature.id)) },
      "sep",
      { label: "Create Equipment", act: bind(() => addChildRecord(feature, "Equipment")) },
      "sep",
      { label: "Create Rack", act: bind(() => addChildRecord(feature, "Rack")) },
      { label: "Create Room", act: bind(() => addChildRecord(feature, "Room")) },
      { label: "Create Floor", act: bind(() => addChildRecord(feature, "Floor")) },
      "sep",
      { label: "Delete", act: bind(() => removeFeature(feature.id)) }
    ].filter((item) => menuAllowed(item)).filter(collapseMenu));
  }
  rows.push("sep");
  rows.push({ label: "Edit Style", act: bind(() => editFeatureStyle(feature.id)) });
  rows.push({ label: "Edit Shape", act: bind(() => editShape(feature.id)) });
  rows.push({ label: "Move or Resize", act: bind(() => beginMoveResize(feature.id)) });
  rows.push("sep");
  rows.push({ label: `Delete ${typeName}`, act: bind(() => removeFeature(feature.id)) });
  return menuGroup(rows.filter((item) => menuAllowed(item)).filter(collapseMenu));
}

function collapseMenu(item, index, list) {
  if (item !== "sep") return true;
  return index > 0 && list[index - 1] !== "sep" && index < list.length - 1;
}

function menuAllowed(item) {
  if (!item || item === "sep" || !item.label) return true;
  if (/^Splice Key Editor|^Patch Editor|^Termination Editor/.test(item.label)) return can("network", "save");
  if (/^Edit |^Move /.test(item.label)) return can("network", "edit") && can("network", "save");
  if (/^Delete/.test(item.label)) return can("network", "delete");
  if (/^Create |^Add |^Insert /.test(item.label)) return can("network", "create");
  return true;
}

const STRAND_SWATCH = {
  bl: "#0072C6", or: "#FF8C00", gr: "#228B22", br: "#8B4513", sl: "#708090", wh: "#F4F4F4",
  rd: "#DC143C", bk: "#111111", yl: "#FFD000", vl: "#7B1FA2", rs: "#FF69B4", aq: "#00CED1"
};

function detailText(value) {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "object") return value.xName || value.xId || "";
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}T/.test(text) ? text.slice(0, 16).replace("T", " ") : text;
}

function detailTable(rows) {
  return `<table class="attr-table"><tbody>${rows.map(([caption, value]) => `<tr><th>${escapeHtml(caption)}</th><td>${escapeHtml(detailText(value))}</td></tr>`).join("")}</tbody></table>`;
}

function strandSwatch(color) {
  const hex = STRAND_SWATCH[String(color || "").toLowerCase()];
  if (!hex) return escapeHtml(color || "");
  return `<span class="strand-color" style="background:${hex}"></span>${escapeHtml(color)}`;
}

function spanTypeLabel(name) {
  const text = String(name || "");
  if (!text || text === "(No Assigned Type)") return text;
  const count = text.match(/(\d+)\s*$/);
  return count ? `(${count[1]} strands) ${text}` : text;
}

function cableSizeList(types) {
  const sizes = new Set();
  (types || []).forEach((item) => {
    const match = String(item.name || "").match(/(\d+)\s*C/i);
    if (match) sizes.add(`${match[1]}C`);
  });
  return [...sizes].sort((left, right) => Number.parseInt(left, 10) - Number.parseInt(right, 10));
}

function currentCableSize(detail) {
  const stored = String(detail.span?.user1 || "");
  if (/^\d+C$/i.test(stored)) return stored.toUpperCase();
  const named = String(detail.spanTypeName || "").match(/(\d+)\s*C/i);
  return named ? `${named[1]}C` : "";
}

function ospRoomStamp(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return attrStamp(value);
  return `${match[3]}-${match[2]}-${match[1]} ${match[4]}:${match[5]}:${match[6] || "00"}`;
}

function attrStamp(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const pad = (part) => String(part).padStart(2, "0");
  let year, month, day, hours, minutes;
  if (/Z$|[+-]\d{2}:\d{2}$/.test(text)) {
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return text;
    year = date.getFullYear();
    month = date.getMonth() + 1;
    day = date.getDate();
    hours = date.getHours();
    minutes = date.getMinutes();
  } else {
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (!match) return text;
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
    hours = Number(match[4]);
    minutes = Number(match[5]);
  }
  const suffix = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 || 12;
  return `${pad(day)}-${pad(month)}-${year} ${pad(hour12)}:${pad(minutes)} ${suffix}`;
}

function withCurrentOption(items, current) {
  const list = (items || []).map((item) => ({ value: item.value ?? "", name: item.name || "" }));
  const text = current == null ? "" : String(current);
  if (text && !list.some((item) => String(item.value) === text)) list.unshift({ value: text, name: text });
  return list;
}

function optionHtml(items, current, labelFor) {
  const selected = current == null ? "" : String(current);
  return items.map((item) => {
    const value = item.value == null ? "" : String(item.value);
    const label = labelFor ? labelFor(item) : (item.name || value);
    return `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
  }).join("");
}

function askSave(message) {
  return new Promise((resolve) => {
    const box = $("save-ask");
    $("save-ask-text").textContent = message;
    box.hidden = false;
    const yes = $("save-ask-yes");
    const no = $("save-ask-no");
    const finish = (answer) => {
      box.hidden = true;
      yes.onclick = null;
      no.onclick = null;
      resolve(answer);
    };
    yes.onclick = () => finish(true);
    no.onclick = () => finish(false);
    yes.focus();
  });
}

const STRAND_SAVE = "Changing the Cable Span Type will add or remove strands when the attributes are updated. Would you like to proceed?";

function spanEditorHtml(detail) {
  const span = detail.span || {};
  const lookups = detail.lookups || {};
  const locked = !(can("network", "edit") && can("network", "save"));
  const off = locked ? " disabled" : "";
  const sizes = cableSizeList(lookups.spantypeid);
  const size = currentCableSize(detail);
  if (size && !sizes.includes(size)) sizes.unshift(size);
  const sizeOptions = optionHtml(sizes.map((item) => ({ value: item, name: item })), size);
  const field = (name, value, extra = "") => `<input data-field="${name}" value="${escapeHtml(value ?? "")}"${extra}${off}>`;
  const area = (name, value) => `<textarea data-field="${name}" rows="2"${off}>${escapeHtml(value ?? "")}</textarea>`;
  const row = (label, control) => `<div class="attr-row"><label>${label}</label>${control}</div>`;
  const strandCount = (item) => Number((String(item.name || "").match(/(\d+)\s*$/) || [])[1] || 0);
  let spanTypes = withCurrentOption(lookups.spantypeid, span.spantypeid);
  if (span.spantypeid) spanTypes = spanTypes.filter((item) => item.value !== "" && item.name !== "(No Assigned Type)");
  spanTypes.sort((left, right) => strandCount(left) - strandCount(right));
  const leadBlank = (items) => {
    const list = [...(items || [])];
    return list.filter((item) => String(item.value ?? "") === "").concat(list.filter((item) => String(item.value ?? "") !== ""));
  };
  const companies = leadBlank(withCurrentOption(lookups.installcompany, span.installcompany));
  if (!companies.some((item) => item.name === "New Dropdown Item")) companies.push({ value: "New Dropdown Item", name: "New Dropdown Item" });
  const designated = [
    { value: "", name: "" },
    { value: "backbone", name: "backbone" },
    { value: "lateral", name: "lateral" },
    { value: "other", name: "other" },
    { value: "unk", name: "unk" },
    { value: "Drop Cable", name: "Drop Cable" }
  ];
  return `<div class="attr-editor">
    <label class="attr-check"><input type="checkbox" data-field="strands"${off}> Display Strands for New Type</label>
    ${row("CABLE SIZE", `<select data-field="size"${off}>${sizeOptions}</select>`)}
    <button type="button" class="attr-more">Show More</button>
    <div class="attr-extra" hidden>
      ${row("spanid", `<input data-field="spanid" value="${escapeHtml(span.spanid || detail.spanId || "")}" readonly>`)}
      ${row("locateid", field("locateid", detail.locateId || span.locateid || ""))}
      ${row("spantypeid", `<select data-field="spantype"${off}>${optionHtml(spanTypes, span.spantypeid, (item) => spanTypeLabel(item.name))}</select>`)}
      ${row("length", `<input data-field="length" type="number" value="${escapeHtml(span.length ?? "")}"${off}>`)}
      ${row("units", `<select data-field="units"${off}>${optionHtml(withCurrentOption([{ value: "ft", name: "ft" }, { value: "m", name: "m" }], span.units || detail.units), span.units || detail.units)}</select>`)}
      ${row("owner", `<select data-field="owner"${off}>${optionHtml(leadBlank(withCurrentOption(lookups.owner, span.owner)), span.owner)}</select>`)}
      ${row("medium", `<input data-field="medium" value="${escapeHtml(span.medium ?? "")}" readonly>`)}
      ${row("designated", `<select data-field="designated"${off}>${optionHtml(withCurrentOption(designated, span.designated), span.designated)}</select>`)}
      ${row("workorderid", `<select data-field="workorder"${off}>${optionHtml(leadBlank(withCurrentOption(lookups.workorderid, span.workorderid)), span.workorderid)}</select>`)}
      ${row("installcompany", `<select data-field="company"${off}>${optionHtml(companies, span.installcompany)}</select>`)}
      ${row("stage", `<select data-field="stage"${off}>${optionHtml(leadBlank(withCurrentOption(lookups.stage, span.stage)), span.stage)}</select>`)}
      ${row("installdate", `<input data-field="installdate" type="date" value="${escapeHtml(dateInputValue(span.installdate))}"${off}>`)}
      ${row("comments", area("comments", span.comments ?? ""))}
      ${row("Reel", `<input value="${escapeHtml(span.reelid ?? "")}" readonly>`)}
      ${row("installcomments", area("installcomments", span.installcomments ?? ""))}
      ${row("updatetime", `<input data-field="updatetime" value="${escapeHtml(attrStamp(span.updatetime))}" readonly>`)}
      ${row("updateuser", `<input data-field="updateuser" value="${escapeHtml(span.updateuser || "")}" readonly>`)}
      ${row("tasklistid", `<input value="${escapeHtml(span.tasklistid ?? "")}" readonly>`)}
      ${row("createtime", `<input value="${escapeHtml(attrStamp(span.createtime))}" readonly>`)}
      ${row("createuser", `<input value="${escapeHtml(span.createuser || "")}" readonly>`)}
    </div>
    <p class="attr-note"></p>
  </div>${locked ? "" : `<div class="attr-footer"><button type="button" class="attr-cancel">Cancel</button><button type="button" class="primary attr-save">Save</button></div>`}`;
}

function wireShowMore(root) {
  if (!root) return;
  const more = root.querySelector(".attr-more");
  const extra = root.querySelector(".attr-extra");
  if (!more || !extra) return;
  more.onclick = () => {
    const opening = extra.hidden;
    extra.hidden = !opening;
    more.textContent = opening ? "Show Less" : "Show More";
  };
}

function wireSpanEditor(detail) {
  const root = $("panel-body");
  wireShowMore(root);
  const find = (name) => root.querySelector(`[data-field="${name}"]`);
  if (!(can("network", "edit") && can("network", "save"))) return;
  const note = (text) => {
    const el = root.querySelector(".attr-note");
    if (el) el.textContent = text || "";
  };
  const save = async (fields) => {
    const saved = await api(`/api/features/${detail.featureId}/span-attributes`, {
      method: "PUT",
      body: JSON.stringify({ fields })
    });
    detail.span = saved.span;
    const stamp = find("updatetime");
    const user = find("updateuser");
    if (stamp) stamp.value = attrStamp(saved.span.updatetime);
    if (user) user.value = saved.span.updateuser || "";
  };
  const bindSelect = (id, message, fieldsFor) => {
    const select = find(id);
    if (!select) return;
    select.dataset.saved = select.value;
    select.dataset.original = select.value;
    select.addEventListener("change", async () => {
      const previous = select.dataset.saved;
      if (select.value === previous) return;
      const yes = await askSave(message);
      if (!yes) {
        select.value = previous;
        return;
      }
      select.dataset.saved = select.value;
      note("");
    });
  };
  const bindText = (id, key) => {
    const input = find(id);
    if (!input) return;
    input.dataset.saved = input.value;
    input.addEventListener("change", async () => {
      const previous = input.dataset.saved;
      if (input.value === previous) return;
      const yes = await askSave("Save this attribute change?");
      if (!yes) {
        input.value = previous;
        return;
      }
      try {
        await save({ [key]: input.value });
        input.dataset.saved = input.value;
        note("");
      } catch (error) {
        input.value = previous;
        note(error.message || "The change was not saved.");
      }
    });
  };
  bindSelect("size", STRAND_SAVE, (value) => ({ user1: value }));
  bindSelect("spantype", STRAND_SAVE, (value) => ({ spantypeid: value }));
  const cable = state.layerFeatures.find((feature) => feature.id === detail.featureId);
  const originalComments = cable?.comments ?? detail.span?.comments ?? "";
  const originalStroke = cable?.style?.stroke || "#008000";
  const showCableColor = (comments, stroke) => {
    if (!cable) return;
    cable.comments = comments;
    cable.style = { ...(cable.style || { kind: "line", weight: 2 }), stroke: stroke || "#008000" };
    state.layerStamp = (state.layerStamp || 0) + 1;
    state.paintSig = "";
    refreshNetwork();
  };
  const commentsField = find("comments");
  if (commentsField) {
    commentsField.addEventListener("input", () => {
      const color = cableCoreColor(commentsField.value);
      showCableColor(commentsField.value, color || originalStroke);
    });
  }
  const win = root.closest(".float-win");
  let kept = false;
  const restoreCableColor = () => {
    if (!kept) showCableColor(originalComments, originalStroke);
  };
  win?.querySelector(".win-close")?.addEventListener("click", restoreCableColor);
  const cancel = root.querySelector(".attr-cancel");
  const saveButton = root.querySelector(".attr-save");
  if (cancel) cancel.onclick = () => {
    restoreCableColor();
    closeWindow(win);
  };
  if (saveButton) saveButton.onclick = async () => {
    try {
      const size = find("size");
      const storedSize = String(detail.span?.user1 || "");
      const comments = find("comments").value;
      await save({
        user1: size.value !== size.dataset.original ? size.value : storedSize,
        spantypeid: find("spantype").value,
        locateid: find("locateid").value,
        length: find("length").value,
        units: find("units").value,
        owner: find("owner").value,
        designated: find("designated").value,
        workorderid: find("workorder").value,
        installcompany: find("company").value === "New Dropdown Item" ? "" : find("company").value,
        stage: find("stage").value,
        installdate: find("installdate").value,
        comments,
        installcomments: find("installcomments").value
      });
      kept = true;
      const designated = find("designated").value;
      if (cable) cable.designated = designated;
      const previousIsCore = Object.values(CABLE_CORE_COLOR).some((item) => item.toUpperCase() === String(originalStroke).toUpperCase());
      const color = designatedCableColor(designated, comments) || cableCoreColor(comments) || (previousIsCore ? "#008000" : originalStroke);
      showCableColor(comments, color);
      note("");
      toast("Save Successful");
      closeWindow(win);
      loadFeatures();
    } catch (error) {
      note(error.message || "The change was not saved.");
    }
  };
}

async function openCableDetail(id, tab) {
  const detail = await api(`/api/features/${id}/cable-detail`);
  const spanLabel = detail.locateId && detail.spanId ? `${detail.locateId} (${detail.spanId})` : (detail.spanId || "");
  let title = tab === "strands" ? `Strand List — ${spanLabel}`
    : tab === "length" ? `Spanlength Detail — ${spanLabel}`
    : tab === "leased" ? `Leased Editor — ${spanLabel}`
    : tab === "taper" ? `Taper Report — ${spanLabel}`
    : tab === "relations" ? `Relations — ${spanLabel}`
    : tab === "cable" ? `Segment ${detail.cableId || ""}`
    : `Span ${spanLabel}`;
  if (tab === "span") title = `${detail.spanId || ""} - ${detail.spanId || ""} - Attribute Editor`;
  const strands = detail.strands || [];
  let body = "";
  if (tab === "span") {
    body = spanEditorHtml(detail);
  } else if (tab === "cable") {
    body = detailTable([
      ["Cable Id", detail.cableId],
      ["Location", detail.cable?.location],
      ["Span", spanLabel],
      ["Span Type", detail.spanTypeName],
      ["RFI Access", detail.cable?.rfiAccess],
      ["Comments", detail.cable?.comments],
      ["Placement", detail.cable?.placement],
      ["Create User", detail.cable?.createUser],
      ["Create Time", attrStamp(detail.cable?.createTime)],
      ["Update User", detail.cable?.updateUser],
      ["Update Time", attrStamp(detail.cable?.updateTime)]
    ]);
  } else if (tab === "relations") {
    const rows = detail.endpoints || [];
    body = rows.length
      ? rows.map((item) => `<button type="button" class="related-item" data-open="${item.featureId || ""}"><span><strong>${escapeHtml(item.name || item.xName || item.xId)}</strong><small>${escapeHtml(item.xType || "")} · ${escapeHtml(item.xId || "")}</small></span></button>`).join("")
      : `<p class="muted">No related splice points are stored for this span.</p>`;
  } else if (tab === "length") {
    const rows = detail.endpoints || [];
    body = `<p class="muted">Units ${escapeHtml(detail.units || "")}</p>
      <table class="strand-table"><thead><tr><th>#</th><th>Object</th><th>Cable Marking In</th><th>Cable Marking Out</th><th>Total Length</th></tr></thead><tbody>
      ${rows.map((item) => `<tr><td>${escapeHtml(item.ord ?? "")}</td><td>${escapeHtml(item.xName || item.name || "")}</td><td>${escapeHtml(detailText(item.lengthIn))}</td><td>${escapeHtml(detailText(item.lengthOut))}</td><td>${escapeHtml(detailText(item.totalLength))}</td></tr>`).join("")}
      </tbody></table>`;
  } else if (tab === "leased") {
    const leased = strands.filter((strand) => strand.leasedInfo);
    body = leased.length
      ? `<table class="strand-table"><thead><tr><th>Strand</th><th>Color</th><th>Label</th><th>Leased</th></tr></thead><tbody>${leased.map((strand) => `<tr><td>${escapeHtml(strand.xNum || strand.num || "")}</td><td>${strandSwatch(strand.color)}</td><td>${escapeHtml(detailText(strand.conntypea))}</td><td>${escapeHtml(detailText(strand.leasedInfo))}</td></tr>`).join("")}</tbody></table>`
      : `<p class="muted">No leased fibers on this span.</p>`;
  } else if (tab === "taper") {
    body = `<p class="muted">No taper report is stored for this span.</p>`;
  } else {
    body = strands.length
      ? `<table class="strand-table"><thead><tr><th>Strand</th><th>Color</th><th>Bundle</th><th>Medium</th><th>Type</th><th>Status</th><th>Label</th><th>Conn Type</th><th>Scale Factor</th><th>Route</th></tr></thead><tbody>
        ${strands.map((strand, index) => `<tr class="strand-row" data-strand="${index}"><td>${escapeHtml(strand.xNum || strand.num || "")}</td><td>${strandSwatch(strand.color)}</td><td>${escapeHtml(detailText(strand.bundle))}</td><td>${escapeHtml(detailText(strand.medium))}</td><td>${escapeHtml(detailText(strand.typ))}</td><td>${escapeHtml(detailText(strand.status))}</td><td>${escapeHtml(detailText(strand.conntypea))}</td><td>${escapeHtml(detailText(strand.conntypez))}</td><td>${escapeHtml(detailText(strand.scalefactor))}</td><td>${escapeHtml(detailText(strand.rtXObject))}</td></tr>`).join("")}
      </tbody></table><div id="strand-detail"></div>`
      : `<p class="muted">No strands are stored for this span.</p>`;
  }
  openPanel(title, `<div class="cable-detail">${body}</div>`, tab !== "span");
  if (tab === "span") wireSpanEditor(detail);
  $("panel-body").querySelectorAll("[data-open]").forEach((button) => {
    button.onclick = () => {
      const featureId = Number(button.dataset.open);
      if (featureId) openFeature(featureId, false);
    };
  });
  $("panel-body").querySelectorAll(".strand-row").forEach((row) => {
    row.onclick = () => {
      const strand = strands[Number(row.dataset.strand)];
      const splices = strand.splices || [];
      const spliceHtml = splices.length
        ? `<h4>Splices</h4>${splices.map((splice) => `<button type="button" class="related-item" data-open="${splice.spliceId}"><span><strong>${escapeHtml(splice.spliceName || "")}</strong><small>${escapeHtml(splice.spliceType || "")} · tray ${escapeHtml(splice.tray || "")} · ${escapeHtml(splice.otherKind || "")} ${escapeHtml(splice.otherSpan || "")} fibers ${escapeHtml(splice.otherFrom ?? "")}-${escapeHtml(splice.otherTo ?? "")}</small></span></button>`).join("")}`
        : `<p class="muted">This strand has no stored splice connection.</p>`;
      $("strand-detail").innerHTML = `<div class="strand-card"><h4>Strand ${escapeHtml(strand.xNum || strand.num || "")}</h4>${detailTable([
        ["Strand Id", strand.strandId || strand.xId],
        ["Number", strand.xNum || strand.num],
        ["Bundle", strand.bundle],
        ["Color", strand.color],
        ["Medium", strand.medium],
        ["Type", strand.typ],
        ["Status", strand.status],
        ["Label", strand.conntypea],
        ["Connector Type", strand.conntypez],
        ["LossDb Per Km", strand.lossdbperkm],
        ["Scale Factor", strand.scalefactor]
      ])}${spliceHtml}</div>`;
      $("strand-detail").querySelectorAll("[data-open]").forEach((button) => {
        button.onclick = () => openFeature(Number(button.dataset.open), false);
      });
    };
  });
}

function attributeRows(fields, editing) {
  return fields.map((field) => {
    const control = editing || (["room", "sp"].includes(field.xType) && field.name === "locationxobject")
      ? fieldEditor(field)
      : `<input value="${escapeHtml(shownValue(field))}" readonly>`;
    return `<div class="attr-row"><label>${escapeHtml(field.caption)}</label>${control}</div>`;
  }).join("");
}

function splitAttributeFields(feature, fields) {
  if (feature.xType === "tp") return { head: fields, rest: [] };
  if (feature.xType === "room") return { head: fields, rest: [] };
  if (feature.xType === "floor") return { head: fields, rest: [] };
  if (["rack", "eqp"].includes(feature.xType)) {
    const extra = (field) => /^ea\d+$/i.test(field.name) || /^(createtime|createuser|updatetime|updateuser)$/i.test(field.name);
    return { head: fields.filter((field) => !extra(field)), rest: fields.filter(extra) };
  }
  const preferred = feature.xType === "bdg" ? ["clli", "traffic"] : [];
  const head = preferred.map((name) => fields.find((field) => field.name === name)).filter(Boolean);
  if (head.length) return { head, rest: fields.filter((field) => !head.includes(field)) };
  const open = fields.filter((field) => !isLockedField(field.name, feature.xType)).slice(0, 2);
  return { head: open, rest: fields.filter((field) => !open.includes(field)) };
}

async function openFeature(id, editing, stack = [], tab = "attributes") {
  const canEdit = can("network", "edit") && can("network", "save");
  if (tab === "attributes") editing = canEdit;
  else if (editing && !canEdit) editing = false;
  const feature = await api(`/api/features/${id}`);
  state.selectedId = id;
  refreshNetwork();
  const fields = fieldsFor(feature);
  const related = feature.related || [];
  const others = (stack || []).filter((item) => item.id !== feature.id);
  const parts = splitAttributeFields(feature, fields);
  const title = tab === "attributes"
    ? `${feature.name || feature.sourceId || feature.typeLabel} - Attribute Editor`
    : `Identify — ${feature.typeLabel}: ${feature.name || feature.sourceId || ""}`;
  const attributeBody = `<div class="attr-editor">
      ${attributeRows(parts.head, editing)}
      ${parts.rest.length ? `<button type="button" class="attr-more">Show More</button><div class="attr-extra" hidden>${attributeRows(parts.rest, editing)}</div>` : ""}
    </div>${editing ? `<div class="attr-footer"><button type="button" class="attr-cancel">Cancel</button><button class="primary" type="submit">Save</button></div>` : ""}`;
  openPanel(title, `
    <form id="feature-form" class="identify">
      ${tab === "attributes" ? attributeBody : ""}
      ${tab === "related" ? (related.length
        ? related.map((item) => `<button type="button" class="related-item" data-open="${item.id}">${swatch(item)}<span><strong>${escapeHtml(item.typeLabel)} — ${escapeHtml(item.name || item.sourceId || "")}</strong><small>${escapeHtml(roleLabel(item.role))} · ID ${escapeHtml(item.sourceId || "")}</small></span></button>`).join("")
        : `<p class="muted">No linked buildings, cables, splices or access points.</p>`) : ""}
      ${tab === "location" ? `<table class="attr-table"><tbody>
        <tr><th>Latitude</th><td>${feature.centroid?.lat ?? ""}</td></tr>
        <tr><th>Longitude</th><td>${feature.centroid?.lng ?? ""}</td></tr>
        <tr><th>Geometry</th><td>${escapeHtml(feature.geometry?.type || "")}</td></tr>
        <tr><th>Network</th><td>${escapeHtml(state.network?.name || "")}</td></tr>
      </tbody></table>` : ""}
      ${others.length ? `<div class="identify-stack">${others.map((item) => `<button type="button" class="stack-item" data-open="${item.id}">${swatch(item)}${escapeHtml(item.typeLabel)} — ${escapeHtml(item.name || item.sourceId || "")}</button>`).join("")}</div>` : ""}
    </form>`);
  if (feature.xType === "tp" && tab === "attributes") $("float-panel")?.classList.add("tp-attr");
  const root = $("panel-body");
  wireShowMore(root);
  $("panel-body").querySelectorAll("[data-tab]").forEach((button) => {
    button.onclick = () => {
      $("panel-body").querySelectorAll("[data-tab]").forEach((item) => item.classList.toggle("active", item === button));
      $("panel-body").querySelectorAll(".identify-pane").forEach((pane) => {
        pane.hidden = pane.dataset.pane !== button.dataset.tab;
      });
    };
  });
  $("panel-body").querySelectorAll("[data-open]").forEach((button) => {
    button.onclick = () => openFeature(Number(button.dataset.open), false, [feature, ...others]);
  });
  const editorForm = root.querySelector("form");
  const cancelEdit = editorForm?.querySelector(".attr-cancel");
  if (cancelEdit) cancelEdit.onclick = () => closeWindow(editorForm.closest(".float-win"));
  if (editorForm) editorForm.onsubmit = async (event) => {
    event.preventDefault();
    const properties = { ...feature.properties };
    editorForm.querySelectorAll("[name]").forEach((element) => {
      if (!element.disabled && !/^(createtime|updatetime)$/i.test(element.name)) properties[element.name] = element.value;
    });
    const style = { ...(feature.style || {}) };
    const name = String(properties.name || feature.name || "").trim();
    properties.name = name;
    if (feature.xType === "tp") {
      const numeric = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
      for (const key of ["ea5", "ea6"]) {
        const value = String(properties[key] ?? "").trim();
        if (value && !numeric.test(value)) {
          toast("input must be a number");
          return;
        }
      }
      const designation = String(properties.designation || "").trim();
      if (Object.prototype.hasOwnProperty.call(TP_DESIGNATION_COLOR, designation)) {
        style.fill = TP_DESIGNATION_COLOR[designation];
      } else if (!designation) {
        style.fill = "#0000FF";
      }
      if (properties.installcompany === "New Dropdown Item") properties.installcompany = "";
    }
    try {
      const saved = await api(`/api/features/${id}`, {
        method: "PUT",
        body: JSON.stringify({ name, properties, style, geometry: feature.geometry })
      });
      const layerItem = state.layerFeatures.find((item) => item.id === id);
      if (layerItem) layerItem.name = saved.name || name;
      state.layerKey = "";
      state.layerStamp = (state.layerStamp || 0) + 1;
      closeWindow(editorForm.closest(".float-win"));
      toast("Save Successful");
      loadFeatures();
    } catch (error) {
      toast(error.message || "The attributes were not saved.");
    }
  };
  if (feature.xType === "eqp" && editorForm) {
    const roomSelect = editorForm.querySelector('[name="roomid"]');
    const rackSelect = editorForm.querySelector('[name="rackid"]');
    const filterRacks = () => {
      if (!rackSelect) return;
      const roomid = roomSelect?.value || "";
      [...rackSelect.options].forEach((option) => {
        if (!option.value) {
          option.hidden = false;
          return;
        }
        const optionRoom = option.dataset.roomid || "";
        option.hidden = roomid ? optionRoom !== roomid : Boolean(optionRoom);
      });
      if (rackSelect.selectedOptions[0]?.hidden) rackSelect.value = "";
    };
    if (roomSelect) roomSelect.onchange = filterRacks;
    filterRacks();
    const typeSelect = editorForm.querySelector('[name="equipmenttypeid"]');
    if (typeSelect) {
      let previous = typeSelect.value;
      typeSelect.onchange = async () => {
        if (typeSelect.value === previous) return;
        const warning = typeSelect.value
          ? "Changing the Equipment Type will reset the Internal Ports and Connectivity. Would you like to proceed?"
          : "Removing the Equipment Type will delete all Internal Ports and Connectivity. Would you like to proceed?";
        const proceed = await askSave(warning);
        if (!proceed) typeSelect.value = previous;
        else previous = typeSelect.value;
      };
    }
  }
  if (feature.xType === "tp" && editorForm) {
    const typeSelect = editorForm.querySelector('[name="fibermngrtypeid"]');
    if (typeSelect) {
      let previous = typeSelect.value;
      typeSelect.onchange = async () => {
        if (typeSelect.value === previous) return;
        const proceed = await askSave("Changing the Termination Point Type will add or remove ports when the attributes are updated. Would you like to proceed?");
        if (!proceed) typeSelect.value = previous;
        else previous = typeSelect.value;
      };
    }
  }
}

function roleLabel(role) {
  return ({
    buildingid: "Building",
    access_pointid: "Access Point",
    enclosureid: "Splice",
    fibermngrid: "Term Point",
    cableid: "Cable",
    poleid: "Pole",
    location: "Location",
    nearby: "At this location",
    roomid: "Room",
    rackid: "Rack",
    floorid: "Floor",
    equipmentid: "Equipment",
    room: "Room",
    floor: "Floor",
    rack: "Rack",
    eqp: "Equipment"
  })[role] || role || "Linked";
}

const LOOKUP_FIELDS = {
  owner: "owner",
  city: "city",
  state: "state",
  zip: "zip",
  installcompany: "installcompany",
  units: "units",
  heightunits: "units",
  lengthunits: "units",
  startdepthunits: "units",
  enddepthunits: "units",
  dimensionunits: "units",
  stage: "stage",
  priority: "priority",
  designation: "designation",
  manufacturer: "manufacturer",
  enclosuretypeid: "enclosuretypeid",
  fibermngrtypeid: "fibermngrtypeid",
  buildingtypeid: "buildingtypeid",
  accesspointtypeid: "access_pointtypeid",
  spantypeid: "spantypeid",
  devicetypeid: "devicetypeid",
  workorderid: "workorderid",
  racktypeid: "racktypeid",
  equipmenttypeid: "equipmenttypeid",
  orientation: "orientation",
  placement: "placement",
  designated: "designated",
  platemarking: "platemarking",
  initiator: "initiator",
  floors: "floors",
  medianetwifi: "medianetwifi",
  startdir: "directions",
  enddir: "directions",
  side: "side",
  portstatus: "status",
  termtype: "termtype",
  category: "category",
  cablesize: "cablesize",
  ductbanktypeid: "ductbanktypeid",
  patchtypeid: "patchtypeid",
  poletypeid: "poletypeid",
  polelinetypeid: "pole_linetypeid",
  planlinetypeid: "planlinetypeid",
  planpointtypeid: "planpointtypeid"
};

const FIELD_CAPTIONS = {
  name: "Name",
  street: "Street",
  city: "City",
  zip: "Zip",
  state: "State",
  owner: "Owner",
  comments: "Comments",
  remarks: "Remarks",
  addressnotes: "Address Notes",
  installcompany: "Install Company",
  installdate: "Install Date",
  installcomments: "Install Comments",
  stage: "Stage",
  placement: "Placement",
  typ: "Type",
  clli: "CLLI",
  traffic: "Traffic",
  typesize: "Type Size",
  rfiaccess: "RFI Access",
  tasklistid: "Task List Id",
  gpslatitude: "GPS Latitude",
  gpslongitude: "GPS Longitude",
  lat: "GPS Latitude",
  lon: "GPS Longitude",
  basements: "# Basements",
  floors: "# Floors",
  diverse_entries: "# Diverse Entries",
  buildingid: "Building Id",
  buildingtypeid: "Building Type",
  access_pointid: "Access Point Id",
  access_pointtypeid: "Access Point Type",
  platemarking: "Plate Marking",
  cableid: "Cable Id",
  spanid: "Span Id",
  locateid: "Locate Id",
  spantypeid: "Span Type",
  designated: "Designated",
  designation: "Designation",
  medium: "Medium",
  length: "Length",
  units: "Units",
  enclosureid: "Enclosure Id",
  enclosuretypeid: "Splice Point Type",
  enclosurecomments: "Enclosure Comments",
  splicecomments: "Splice Comments",
  traysused: "Trays Used",
  portsavail: "Ports Available",
  priority: "Priority",
  fibermngrid: "Fibermngr Id",
  fibermngrtypeid: "Termination Point Type",
  rack_unit: "rackunit",
  pos: "Pos",
  workorderid: "Work Order",
  roomid: "Room Id",
  floorid: "Floor Id",
  rackid: "Rack Id",
  equipmentid: "Equipment Id",
  entry_info: "Entry Info",
  phone: "Phone",
  floor: "Floor",
  description: "Description",
  modelnumber: "Model Number",
  rack_weight: "Rack Weight",
  dimension_units: "Dimensional Units",
  height: "Height",
  width: "Width",
  depth: "Depth",
  weight_capacity: "Weight Capacity",
  hole_spacing: "Hole Spacing",
  lineupid: "lineup id",
  racktypeid: "Rack Type",
  equipmenttypeid: "Equpment Type",
  product_description: "Product Description",
  product_number: "Product Number",
  part_number: "Part Number",
  voltage: "Voltage",
  current_amps: "Current Amps",
  heat: "Heat",
  weight: "Weight",
  type_designation: "Type Designation",
  suffix: "Suffix",
  asset_number: "Asset Number",
  serial_number: "Serial Number",
  orientation: "Orientation",
  slot: "Slot",
  maintspan: "Maintspan",
  ip_address: "IP Address",
  cifa_number: "CIFA Number",
  purchase_date: "Purchase Date",
  warranty: "Warranty",
  warranty_expiration_date: "Warranty Expiration",
  service_contract: "Service Contract",
  snmp_managed: "SNMP Managed",
  operational_gain: "Operational Gain",
  power: "Power",
  cost: "Cost",
  manufacturer: "Manufacturer",
  createtime: "Create Time",
  createuser: "Create User",
  updatetime: "Update Time",
  updateuser: "Update User",
  slackid: "Slack Loop Id",
  poleid: "Pole Id",
  docid: "Document Id",
  ductbankid: "Duct Bank Id",
  planpointid: "Plan Point Id",
  planpointtypeid: "Plan Point Type",
  planlineid: "Plan Line Id",
  planlinetypeid: "Plan Line Type",
  xtype: "XType",
  x_table: "X Table",
  x_id: "X ID",
  locationxobject: "Location"
};

function choiceList(name) {
  const key = String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const lookupKey = LOOKUP_FIELDS[key];
  const list = lookupKey && state.lookups ? state.lookups[lookupKey] : null;
  return list && list.length ? list : null;
}

function isLockedField(name, xType) {
  const key = String(name || "").toLowerCase();
  if (["enclosureid", "buildingid", "fibermngrid", "access_pointid", "cableid", "spanid", "gpslatitude", "gpslongitude", "updatetime", "updateuser", "createtime", "createuser", "poleid"].includes(key)) return true;
  if (xType === "room" && ["roomid", "pos", "locationxobject", "x_id", "x_table"].includes(key)) return true;
  if (xType === "floor" && ["floorid", "pos", "locationxobject", "x_id", "x_table"].includes(key)) return true;
  if (xType === "rack" && ["rackid", "pos", "locationxobject", "x_id", "x_table"].includes(key)) return true;
  if (xType === "eqp" && ["equipmentid", "x_id", "x_table"].includes(key)) return true;
  return false;
}

function dateInputValue(value) {
  const text = String(value || "").trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  const dmy = text.match(/^(\d{2})-(\d{2})-(\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return "";
}

function isInstallDate(name) {
  const key = String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return key === "installdate" || key.endsWith("installdate");
}

const TYPE_ID_FIELDS = {
  buildingtypeid: "Building Type",
  access_pointtypeid: "Access Point Type",
  enclosuretypeid: "Splice Point Type",
  fibermngrtypeid: "Term Point Type",
  spantypeid: "Span Type",
  devicetypeid: "PON Splitter Type",
  racktypeid: "Rack Type",
  equipmenttypeid: "Equipment Type",
  ductbanktypeid: "Duct Bank Type",
  patchtypeid: "Patch Type",
  poletypeid: "Pole Type",
  pole_linetypeid: "Aerial Strand Type",
  planlinetypeid: "Plan Line Type",
  planpointtypeid: "Plan Point Type"
};

function materialTypeChoices(objectType) {
  const options = [{ value: "", label: "(No Assigned Type)" }];
  const seen = new Set([""]);
  const spec = MATERIAL_TYPES.find((row) => row.label === objectType);
  for (const item of state.catalog || []) {
    if (item.object_type !== objectType) continue;
    if (item.category && item.category !== "material_type" && item.category !== "osp_lookup" && item.category !== "default_type") continue;
    const value = String(item.properties?.xId ?? (spec && item.properties?.[spec.idField]) ?? item.properties?.value ?? item.id);
    if (seen.has(value)) continue;
    seen.add(value);
    options.push({ value, label: item.name });
  }
  for (const name of DEFAULT_TYPE_OPTIONS[objectType] || []) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    options.push({ value: name, label: name });
  }
  return options;
}

function materialTypeLookupLabel(spec, item) {
  const name = String(item?.name || "");
  const capacity = item?.properties?.capacity;
  if (spec?.key === "tpt" && capacity != null && capacity !== "") {
    return `(${capacity} port${Number(capacity) === 1 ? "" : "s"}) ${name}`;
  }
  return name;
}

function typeIdChoices(field) {
  const objectType = TYPE_ID_FIELDS[field.name];
  if (!objectType) return null;
  const spec = MATERIAL_TYPES.find((row) => row.label === objectType);
  const options = [{ value: "", label: "(No Assigned Type)" }];
  const seen = new Set([""]);
  for (const item of state.catalog || []) {
    if (item.object_type !== objectType || item.category !== "material_type") continue;
    const value = String(item.properties?.xId ?? (spec && item.properties?.[spec.idField]) ?? item.id);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    options.push({ value, label: materialTypeLookupLabel(spec, item) || value });
  }
  if (options.length === 1) {
    const fallback = choiceList(field.name);
    return fallback && fallback.length ? fallback : options;
  }
  return options;
}

function ispSelectChoices(field) {
  const options = field.ispOptions || {};
  if (field.xType === "room" && field.name === "floorid") {
    return [{ value: "", label: "(No Assigned Floor)" }].concat(
      (options.floors || []).map((item) => ({ value: String(item.sourceId), label: item.name }))
    );
  }
  if (["rack", "eqp"].includes(field.xType) && field.name === "roomid") {
    return [{ value: "", label: "(No Assigned Room)" }].concat(
      (options.rooms || []).map((item) => ({ value: String(item.sourceId), label: item.name }))
    );
  }
  if (field.xType === "eqp" && field.name === "rackid") {
    return [{ value: "", label: "(No Assigned Rack)" }].concat(
      (options.racks || []).map((item) => ({
        value: String(item.sourceId),
        label: item.name,
        roomid: item.roomid == null ? "" : String(item.roomid)
      }))
    );
  }
  if (field.name === "racktypeid") return materialTypeChoices("Rack Type");
  if (field.name === "equipmenttypeid") return materialTypeChoices("Equipment Type");
  return null;
}

function fieldEditor(field) {
  const locked = isLockedField(field.name, field.xType) || (field.xType === "tp" && field.name === "tasklistid");
  if (locked) {
    if (field.xType === "room" && field.name === "locationxobject") {
      return `<span class="loc-field">${objectIcon("bdg")}<input name="${escapeHtml(field.name)}" value="${escapeHtml(field.value)}" readonly></span>`;
    }
    if (/^(createtime|updatetime)$/i.test(field.name)) {
      return `<input name="${escapeHtml(field.name)}" value="${escapeHtml(["room", "floor"].includes(field.xType) ? ospRoomStamp(field.value) : attrStamp(field.value))}" readonly>`;
    }
    const type = field.xType === "tp" && /time$/i.test(field.name) ? "datetime-local" : "text";
    const value = type === "datetime-local" ? String(field.value || "").slice(0, 19) : field.value;
    return `<input name="${escapeHtml(field.name)}" type="${type}" value="${escapeHtml(value)}" readonly>`;
  }
  let choices = ispSelectChoices(field) || typeIdChoices(field) || choiceList(field.name);
  if (!choices && field.customdropdown) {
    choices = choiceList(field.name) || (state.lookups[field.name]?.length ? state.lookups[field.name] : null);
  }
  if (!choices && field.name === "manufacturer" && ["rack", "eqp"].includes(field.xType)) {
    choices = [{ value: "", label: "" }, ...MAKERS.map((name) => ({ value: name, label: name }))];
  }
  if (field.xType === "tp" && field.name === "fibermngrtypeid" && choices) {
    choices = choices.filter((option) => option.value !== "" && option.label !== "(No Assigned Type)");
  }
  if (field.xType === "tp" && field.name === "installcompany" && choices && !choices.some((option) => option.label === "New Dropdown Item")) {
    choices = choices.concat([{ value: "New Dropdown Item", label: "New Dropdown Item" }]);
  }
  if (field.xType === "tp" && field.name === "designation") {
    const options = ["LIVE", "NOT LIVE", "NONE", "Orange", "Under Construction", "Godown / Shop"];
    choices = [{ value: "", label: "" }].concat(options.map((name) => ({ value: name, label: name })));
  }
  if (field.xType === "pole" && field.name === "designation" && state.lookups.poledesignation?.length) {
    choices = state.lookups.poledesignation;
  }
  if (field.xType === "planp" && field.name === "designation" && state.lookups.planpxdesignation?.length) {
    choices = state.lookups.planpxdesignation;
  }
  if (field.xType === "planl" && field.name === "designation" && state.lookups.planlxdesignation?.length) {
    choices = state.lookups.planlxdesignation;
  }
  if (field.xType === "pole" && field.name === "typ" && state.lookups.poletype?.length) {
    choices = state.lookups.poletype;
  }
  if (field.xType === "pln" && field.name === "typ" && state.lookups.aerialstrandtype?.length) {
    choices = state.lookups.aerialstrandtype;
  }
  if (field.xType === "planp" && field.name === "xtype" && state.lookups.planpxtype?.length) {
    choices = state.lookups.planpxtype;
  }
  if (field.xType === "planl" && field.name === "xtype" && state.lookups.planlxtype?.length) {
    choices = state.lookups.planlxtype;
  }
  if (choices) {
    const current = field.value === null || field.value === undefined ? "" : String(field.value);
    const options = choices.map((option) => (typeof option === "string" ? { value: option, label: option } : option));
    if (!options.some((option) => option.value === current)) options.unshift({ value: current, label: current });
    return `<select name="${escapeHtml(field.name)}">${options.map((option) => `<option value="${escapeHtml(option.value)}" ${option.value === current ? "selected" : ""} ${option.roomid != null ? `data-roomid="${escapeHtml(option.roomid)}"` : ""}>${escapeHtml(option.label)}</option>`).join("")}</select>`;
  }
  if (field.xType === "bdg" && (field.name === "clli" || field.name === "traffic")) {
    const preset = field.name === "clli"
      ? ["unk", ...Array.from({ length: 20 }, (_, index) => String(index + 1)), "0"]
      : ["unk", "NO", "YES"];
    const current = field.value === null || field.value === undefined ? "" : String(field.value);
    const options = preset.map((value) => ({ value, label: value }));
    if (current && !options.some((option) => option.value === current)) options.unshift({ value: current, label: current });
    const selected = options.some((option) => option.value === current) ? current : "unk";
    return `<select name="${escapeHtml(field.name)}">${options.map((option) => `<option value="${escapeHtml(option.value)}" ${option.value === selected ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}</select>`;
  }
  if (field.xType === "tp" && field.name === "comments") {
    return `<textarea name="${escapeHtml(field.name)}">${escapeHtml(field.value)}</textarea>`;
  }
  if (field.xType === "bdg" && (field.name === "comments" || field.name === "addressnotes")) {
    return `<textarea class="attr-expand" name="${escapeHtml(field.name)}" rows="4">${escapeHtml(field.value)}</textarea>`;
  }
  if (field.xType === "sp" && (field.name === "comments" || field.name === "splicecomments" || field.name === "enclosurecomments")) {
    return `<textarea class="attr-expand" name="${escapeHtml(field.name)}" rows="4">${escapeHtml(field.value)}</textarea>`;
  }
  if (field.xType === "sp" && field.name === "locationxobject") {
    const icon = objectIcon(field.locationType === "ap" || field.locationType === "pole" ? field.locationType : "bdg");
    return `<span class="loc-field">${icon}<input name="${escapeHtml(field.name)}" value="${escapeHtml(field.value)}" readonly></span>`;
  }
  if (field.xType === "tp" && field.name === "pos") {
    return `<input name="${escapeHtml(field.name)}" type="number" value="${escapeHtml(field.value)}">`;
  }
  if (isInstallDate(field.name)) {
    return `<input name="${escapeHtml(field.name)}" type="date" value="${escapeHtml(dateInputValue(field.value))}">`;
  }
  if (String(field.value).length > 80) return `<textarea name="${escapeHtml(field.name)}">${escapeHtml(field.value)}</textarea>`;
  return `<input name="${escapeHtml(field.name)}" value="${escapeHtml(field.value)}">`;
}

function prettyCaption(name, caption) {
  if (caption && caption !== name) return caption;
  if (FIELD_CAPTIONS[name]) return FIELD_CAPTIONS[name];
  return String(name || "")
    .replace(/_/g, " ")
    .replace(/id$/i, " Id")
    .replace(/\b(gps|clli|osp)\b/gi, (part) => part.toUpperCase())
    .replace(/\b\w/g, (part) => part.toUpperCase());
}

const EXTRA_FIELDS = {};

const ROOM_EDITOR_FIELDS = [
  ["roomid", "roomid"],
  ["name", "name"],
  ["x_table", "x_table"],
  ["x_id", "x_id"],
  ["floorid", "floorid"],
  ["floor", "floor"],
  ["pos", "pos"],
  ["entry_info", "entry_info"],
  ["phone", "phone"],
  ["locationxobject", "Location"],
  ["createtime", "Create Time"],
  ["createuser", "Create User"],
  ["updatetime", "updatetime"],
  ["updateuser", "updateuser"]
];

const FLOOR_EDITOR_FIELDS = [
  ["floorid", "Floor Id"],
  ["name", "Name"],
  ["pos", "Pos"],
  ["createtime", "Create Time"],
  ["createuser", "Create User"],
  ["updatetime", "Update Time"],
  ["updateuser", "Update User"]
];

function roomLocationValue(properties) {
  const table = String(properties?.x_table || "").toLowerCase();
  const xid = properties?.x_id;
  if (table === "building" && xid != null && String(xid).trim() !== "") return `BDG-${xid}`;
  return displayValue(properties?.locationxobject);
}

function fieldsFor(feature) {
  const properties = feature.properties || {};
  if (feature.xType === "room") {
    return ROOM_EDITOR_FIELDS.map(([name, caption]) => ({
      name,
      caption,
      value: name === "locationxobject" ? roomLocationValue(properties) : displayValue(properties[name]),
      xType: "room",
      ispOptions: feature.ispOptions
    }));
  }
  if (feature.xType === "floor") {
    return FLOOR_EDITOR_FIELDS.map(([name, caption]) => ({
      name,
      caption,
      value: displayValue(properties[name]),
      xType: "floor"
    }));
  }
  const defs = state.fieldDefs
    .filter((field) => field.x_type === feature.xType && field.visible !== false)
    .sort((a, b) => (a.fieldorder || 0) - (b.fieldorder || 0) || String(a.caption).localeCompare(String(b.caption)));
  const seen = new Set();
  const fields = [];
  for (const extra of EXTRA_FIELDS[feature.xType] || []) {
    if (seen.has(extra.name)) continue;
    seen.add(extra.name);
    fields.push({ name: extra.name, caption: extra.caption, value: displayValue(properties[extra.name]) });
  }
  for (const field of defs) {
    if (seen.has(field.fieldname)) continue;
    seen.add(field.fieldname);
    const attr = (state.catalog || []).find((item) =>
      item.category === "table_attribute"
      && item.object_type === feature.xType
      && (item.name === field.fieldname || item.properties?.fieldname === field.fieldname)
    );
    fields.push({
      name: field.fieldname,
      caption: ["tp", "room"].includes(feature.xType) ? (field.caption || field.fieldname) : prettyCaption(field.fieldname, field.caption),
      value: displayValue(properties[field.fieldname]),
      xType: feature.xType,
      ispOptions: feature.ispOptions,
      customdropdown: Boolean(attr?.properties?.customdropdown)
    });
  }
  if (!fields.length) {
    return [
      { name: "name", caption: "Name", value: displayValue(properties.name || feature.name) },
      { name: "comments", caption: "Comments", value: displayValue(properties.comments) }
    ];
  }
  return feature.xType === "sp" ? spliceAttributeFields(feature, fields) : fields;
}

function spliceLocation(feature) {
  const related = feature.related || [];
  const lng = Number(feature.centroid?.lng);
  const lat = Number(feature.centroid?.lat);
  let hosted = null;
  if (Number.isFinite(lng) && Number.isFinite(lat)) {
    for (const item of state.layerFeatures || []) {
      if (item.xType !== "bdg" || !item.geometry) continue;
      const kind = item.geometry.type;
      if (kind !== "Polygon" && kind !== "MultiPolygon") continue;
      try {
        if (geometryContains(lng, lat, item.geometry)) {
          hosted = item;
          break;
        }
      } catch {
        continue;
      }
    }
  }
  const linked = related.find((item) => item.xType === "bdg" && (item.role === "buildingid" || item.role === "location"))
    || related.find((item) => item.xType === "bdg");
  const host = linked || hosted;
  if (host) return { name: host.name || "", locationType: "bdg" };
  const parent = related.find((item) => item.role === "location")
    || related.find((item) => item.role === "access_pointid" || item.role === "poleid");
  const stored = displayValue(feature.properties?.locationxobject);
  return { name: stored || parent?.name || "", locationType: parent?.xType || "" };
}

function spliceAttributeFields(feature, fields) {
  const hidden = new Set(["x_table", "x_id", "access_pointid", "buildingid"]);
  const next = fields.filter((field) => !hidden.has(field.name)).map((field) => ({ ...field, xType: "sp" }));
  for (const field of next) {
    if (field.name === "enclosuretypeid") field.caption = "enclosuretypeid";
    if (field.name === "workorderid") field.caption = "Work OrderID";
    if (field.name === "locationxobject") {
      const location = spliceLocation(feature);
      field.value = location.name;
      field.locationType = location.locationType;
    }
  }
  const take = (name) => {
    const index = next.findIndex((field) => field.name === name);
    return index >= 0 ? next.splice(index, 1)[0] : null;
  };
  return [take("enclosuretypeid"), take("locationxobject"), take("name"), ...next].filter(Boolean);
}

function displayValue(value) {
  if (value && typeof value === "object") {
    return value.xName || value.name || JSON.stringify(value);
  }
  if (value === null || value === undefined) return "";
  return String(value);
}

function shownValue(field) {
  const choices = ispSelectChoices(field) || choiceList(field.name);
  if (choices) {
    const match = choices.find((option) => String(option.value) === String(field.value));
    if (match && match.label) return match.label;
  }
  const text = displayValue(field.value);
  if (/^(createtime|updatetime)$/i.test(field.name)) return ["room", "floor"].includes(field.xType) ? ospRoomStamp(text) : attrStamp(text);
  if (/date|time/i.test(field.name)) {
    const iso = text.match(/^(\d{4}-\d{2}-\d{2})T/);
    if (iso) return iso[1];
  }
  return text;
}

function row(caption, name, value, editing, type = "text") {
  const control = editing
    ? (String(value).length > 80
      ? `<textarea name="${name}">${escapeHtml(value)}</textarea>`
      : `<input name="${name}" type="${type}" value="${escapeHtml(value)}">`)
    : `<div>${escapeHtml(value) || "—"}</div>`;
  return `<div class="form-row"><label>${escapeHtml(caption)}</label>${control}</div>`;
}

async function editShape(id) {
  if (!(can("network", "edit") && can("network", "save"))) return;
  if (state.moveEdit) cancelMoveEdit();
  if (state.shapeEdit && state.shapeEdit.id !== id && !(await cancelShapeEdit())) return;
  if (state.shapeEdit?.id === id) return;
  const feature = state.layerFeatures.find((item) => item.id === id) || await api(`/api/features/${id}`);
  if (!feature.geometry || feature.geometry.type === "Point") {
    openPanel("Edit shape", "<p class=\"hint\">This item is a point. Use Edit to change its details.</p>");
    return;
  }
  if (!shapeLines(feature.geometry).length) {
    openPanel("Edit shape", "<p class=\"hint\">This outline cannot be edited.</p>");
    return;
  }
  if (state.map.getZoom() < 18) await zoomToFeature(id);
  const current = state.layerFeatures.find((item) => item.id === id) || feature;
  const original = JSON.parse(JSON.stringify(current.geometry));
  const geometry = JSON.parse(JSON.stringify(original));
  if (state.editOverlay) state.editOverlay.setMap(null);
  state.editOverlay = null;
  state.editingId = id;
  state.shapeEdit = { id, feature: current, original, geometry, drag: null };
  current.geometry = geometry;
  ensureShapeEditLayer();
  state.layerStamp = (state.layerStamp || 0) + 1;
  refreshNetwork();
  placeShapeHandles();
}

function ensureShapeEditLayer() {
  let host = document.getElementById("shape-edit");
  if (!host) {
    host = document.createElement("div");
    host.id = "shape-edit";
    state.map.getDiv().appendChild(host);
  }
  return host;
}

function shapeLines(geometry) {
  if (!geometry) return [];
  if (geometry.type === "LineString") return [{ coords: geometry.coordinates, closed: false }];
  if (geometry.type === "MultiLineString") return geometry.coordinates.map((coords) => ({ coords, closed: false }));
  if (geometry.type === "Polygon") return geometry.coordinates.map((coords) => ({ coords, closed: true }));
  if (geometry.type === "MultiPolygon") return geometry.coordinates.flatMap((polygon) => polygon.map((coords) => ({ coords, closed: true })));
  return [];
}

function shapeVertexCount(line) {
  return line.closed ? Math.max(0, line.coords.length - 1) : line.coords.length;
}

function pointSegmentMeters(lat, lng, start, end) {
  const cos = Math.cos(lat * Math.PI / 180);
  const px = lng * 111320 * cos;
  const py = lat * 110540;
  const ax = start[0] * 111320 * cos;
  const ay = start[1] * 110540;
  const bx = end[0] * 111320 * cos;
  const by = end[1] * 110540;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function hitShapePart(lat, lng) {
  if (!state.shapeEdit) return null;
  const lines = shapeLines(state.shapeEdit.geometry);
  const limit = Math.max(metersPerPixel(lat) * 14 / Math.max(extraScale(), 1), 0.25);
  let vertex = null;
  let vertexDist = limit;
  lines.forEach((line, lineIndex) => {
    const count = shapeVertexCount(line);
    for (let index = 0; index < count; index += 1) {
      const dist = distanceMeters(lat, lng, line.coords[index][1], line.coords[index][0]);
      if (dist <= vertexDist) {
        vertexDist = dist;
        vertex = { kind: "vertex", lineIndex, index };
      }
    }
  });
  if (vertex) return vertex;
  let segment = null;
  let segmentDist = limit;
  lines.forEach((line, lineIndex) => {
    const count = shapeVertexCount(line);
    const segments = line.closed ? count : Math.max(0, count - 1);
    for (let index = 0; index < segments; index += 1) {
      const start = line.coords[index];
      const end = line.coords[(index + 1) % count];
      const dist = pointSegmentMeters(lat, lng, start, end);
      if (dist <= segmentDist) {
        segmentDist = dist;
        segment = { kind: "segment", lineIndex, index };
      }
    }
  });
  return segment;
}

function shapeGeometryChanged() {
  const edit = state.shapeEdit;
  if (!edit) return false;
  return JSON.stringify(edit.geometry) !== JSON.stringify(edit.original);
}

function applyShapeGeometry(geometry) {
  const edit = state.shapeEdit;
  if (!edit) return;
  edit.geometry = geometry;
  const live = state.layerFeatures.find((item) => item.id === edit.id) || edit.feature;
  edit.feature = live;
  if (live) {
    live.geometry = geometry;
    const center = geometryCenter(geometry);
    if (center) live.centroid = center;
  }
  syncShapeOverlay();
  placeShapeHandles();
}

function syncShapeOverlay() {
  const edit = state.shapeEdit;
  if (!edit) return;
  const path = document.querySelector(`#shape-layer [data-shape="shape-${edit.id}"]`);
  if (path) {
    path.setAttribute("d", geometryScreenPath(edit.geometry));
    return;
  }
  if (document.getElementById("shape-canvas")) drawPaneCanvas();
}

function placeShapeHandles() {
  const host = document.getElementById("shape-edit");
  if (!state.shapeEdit || !state.map) {
    if (host) host.replaceChildren();
    return;
  }
  const layer = host || ensureShapeEditLayer();
  const dots = [];
  shapeLines(state.shapeEdit.geometry).forEach((line) => {
    const count = shapeVertexCount(line);
    for (let index = 0; index < count; index += 1) {
      dots.push({ coord: line.coords[index], mid: false });
      const next = line.coords[(index + 1) % count];
      if (line.closed || index < count - 1) dots.push({ coord: [(line.coords[index][0] + next[0]) / 2, (line.coords[index][1] + next[1]) / 2], mid: true });
    }
  });
  while (layer.children.length < dots.length) layer.appendChild(document.createElement("span"));
  while (layer.children.length > dots.length) layer.lastChild.remove();
  dots.forEach((dot, index) => {
    const node = layer.children[index];
    node.className = dot.mid ? "shape-vertex shape-mid" : "shape-vertex";
    const [x, y] = screenPoint(dot.coord[1], dot.coord[0]);
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
  });
}

function setShapeCoordinate(line, index, lng, lat) {
  const point = line.coords[index];
  point[0] = lng;
  point[1] = lat;
  if (line.closed && index === 0) {
    const close = line.coords[line.coords.length - 1];
    close[0] = lng;
    close[1] = lat;
  }
}

function startShapeDrag(hit, at) {
  const edit = state.shapeEdit;
  if (!edit || !hit) return;
  state.map.setOptions({ draggable: false });
  edit.drag = {
    ...hit,
    lat: at.lat,
    lng: at.lng,
    snapshot: JSON.parse(JSON.stringify(edit.geometry))
  };
}

function moveShapeDrag(at) {
  const edit = state.shapeEdit;
  if (!edit?.drag) return;
  const next = JSON.parse(JSON.stringify(edit.drag.snapshot));
  const line = shapeLines(next)[edit.drag.lineIndex];
  if (!line) return;
  if (edit.drag.kind === "segment") {
    line.coords.splice(edit.drag.index + 1, 0, [at.lng, at.lat]);
    edit.drag.kind = "vertex";
    edit.drag.index += 1;
    edit.drag.snapshot = JSON.parse(JSON.stringify(next));
  } else {
    setShapeCoordinate(line, edit.drag.index, at.lng, at.lat);
  }
  edit.drag.moved = true;
  applyShapeGeometry(next);
}

function endShapeDrag() {
  const edit = state.shapeEdit;
  if (!edit?.drag) return;
  edit.drag = null;
  if (state.map) state.map.setOptions({ draggable: extraScale() <= 1.001 });
}

function finishShapeEdit() {
  const edit = state.shapeEdit;
  if (edit?.outline) edit.outline.setMap(null);
  if (state.editOverlay) state.editOverlay.setMap(null);
  state.editOverlay = null;
  state.shapeEdit = null;
  if (edit && state.editingId === edit.id) state.editingId = null;
  const host = document.getElementById("shape-edit");
  if (host) host.replaceChildren();
  if (state.map) state.map.setOptions({ draggable: extraScale() <= 1.001 });
}

async function saveShapeEdit() {
  const edit = state.shapeEdit;
  if (!edit) return;
  endShapeDrag();
  if (!(await askSave("Save this shape change?"))) return;
  try {
    await api(`/api/features/${edit.id}`, {
      method: "PUT",
      body: JSON.stringify({ geometry: edit.geometry })
    });
    edit.feature.geometry = JSON.parse(JSON.stringify(edit.geometry));
    finishShapeEdit();
    state.layerKey = "";
    state.layerStamp = (state.layerStamp || 0) + 1;
    refreshNetwork();
    toast("Save Successful");
    loadFeatures();
  } catch (error) {
    toast(error.message || "The shape was not saved.");
  }
}

async function resetShapeEdit() {
  const edit = state.shapeEdit;
  if (!edit) return;
  endShapeDrag();
  if (!(await askSave("Reset this shape?"))) return;
  applyShapeGeometry(JSON.parse(JSON.stringify(edit.original)));
}

async function cancelShapeEdit() {
  const edit = state.shapeEdit;
  if (!edit) return true;
  if (!(await askSave("Cancel this shape change?"))) return false;
  endShapeDrag();
  const restored = JSON.parse(JSON.stringify(edit.original));
  const live = state.layerFeatures.find((item) => item.id === edit.id) || edit.feature;
  if (live) {
    live.geometry = restored;
    const center = geometryCenter(restored);
    if (center) live.centroid = center;
  }
  finishShapeEdit();
  state.layerStamp = (state.layerStamp || 0) + 1;
  refreshNetwork();
  return true;
}

function dashedLine(path) {
  return new google.maps.Polyline({
    path,
    strokeOpacity: 0,
    clickable: false,
    zIndex: 7,
    icons: [{
      icon: { path: "M 0,-1 0,1", strokeOpacity: 1, scale: 2.4, strokeColor: "#222222" },
      offset: "0",
      repeat: "9px"
    }]
  });
}

function coordPath(coords) {
  return coords.map(([lng, lat]) => ({ lng, lat }));
}

function openMoveMenu(domEvent, at) {
  const edit = state.moveEdit;
  if (!edit) return;
  if (edit.menuStamp && performance.now() - edit.menuStamp < 400) return;
  if (edit.drag) endMoveDrag();
  edit.menuStamp = performance.now();
  openMenu(domEvent, [edit.feature], at);
}

function bindMoveMenu(shape) {
  if (!shape || shape.__moveMenu) return;
  shape.__moveMenu = true;
  shape.addListener("rightclick", (event) => {
    event.domEvent?.preventDefault();
    event.domEvent?.stopPropagation();
    const at = event.latLng ? { lat: event.latLng.lat(), lng: event.latLng.lng() } : null;
    openMoveMenu(event.domEvent, at);
  });
}

function makeMoveOverlay(geometry) {
  if (geometry.type === "LineString" || geometry.type === "MultiLineString") {
    const line = geometry.type === "LineString" ? geometry.coordinates : geometry.coordinates[0];
    const shape = dashedLine(coordPath(line));
    shape.setOptions({ clickable: true, zIndex: 7 });
    bindMoveMenu(shape);
    return { shape, line: null };
  }
  const rings = geometry.type === "Polygon" ? geometry.coordinates : geometry.coordinates[0];
  const shape = new google.maps.Polygon({
    paths: ringsToPaths(rings),
    strokeWeight: 0,
    fillColor: "#ead7a8",
    fillOpacity: 0.92,
    clickable: true,
    zIndex: 6
  });
  bindMoveMenu(shape);
  const line = dashedLine(coordPath(rings[0]));
  return { shape, line };
}

function showMoveOverlay(overlay, geometry) {
  if (!overlay) return;
  if (geometry.type === "LineString" || geometry.type === "MultiLineString") {
    const line = geometry.type === "LineString" ? geometry.coordinates : geometry.coordinates[0];
    overlay.shape.setPath(line.map(([lng, lat]) => ({ lng, lat })));
    return;
  }
  const rings = geometry.type === "Polygon" ? geometry.coordinates : geometry.coordinates[0];
  overlay.shape.setPaths(ringsToPaths(rings));
  if (overlay.line) overlay.line.setPath(coordPath(rings[0]));
}

function clearMoveOverlay(overlay) {
  if (!overlay) return;
  overlay.shape.setMap(null);
  if (overlay.line) overlay.line.setMap(null);
}

function cableLines(geometry) {
  if (!geometry) return [];
  if (geometry.type === "LineString") return [geometry.coordinates];
  if (geometry.type === "MultiLineString") return geometry.coordinates;
  return [];
}

function nearestAnchorId(point) {
  let bestId = null;
  let best = 1.5;
  for (const feature of state.layerFeatures) {
    if (!["sp", "tp", "bdg", "ap", "pole"].includes(feature.xType)) continue;
    const center = feature.centroid || geometryCenter(feature.geometry);
    if (!center) continue;
    const meters = distanceMeters(point[1], point[0], center.lat, center.lng);
    if (meters <= best) {
      best = meters;
      bestId = feature.id;
    }
  }
  return bestId;
}

function captureCableLinks(edit) {
  const links = [];
  const anchor = edit.feature?.centroid || geometryCenter(edit.geometry);
  const base = geometryCenter(edit.geometry);
  edit.cableAnchor = anchor ? { lng: anchor.lng, lat: anchor.lat } : null;
  edit.cableBase = base ? { lng: base.lng, lat: base.lat } : null;
  if (!edit.cableAnchor || !["sp", "tp", "bdg", "ap", "pole"].includes(edit.feature?.xType)) {
    edit.cableLinks = links;
    return;
  }
  for (const feature of state.layerFeatures) {
    if (feature.xType !== "cab" || feature.id === edit.id) continue;
    cableLines(feature.geometry).forEach((line, lineIndex) => {
      if (!line || line.length < 2) return;
      [0, line.length - 1].forEach((index) => {
        if (nearestAnchorId(line[index]) === edit.id) {
          links.push({ id: feature.id, lineIndex, index, original: [line[index][0], line[index][1]] });
        }
      });
    });
  }
  edit.cableLinks = links;
}

function applyCableLinks(edit) {
  const after = geometryCenter(edit.geometry);
  if (!after || !edit.cableAnchor || !edit.cableBase || !edit.cableLinks?.length) return;
  const lng = edit.cableAnchor.lng + (after.lng - edit.cableBase.lng);
  const lat = edit.cableAnchor.lat + (after.lat - edit.cableBase.lat);
  const seen = new Set();
  for (const link of edit.cableLinks) {
    const feature = state.layerFeatures.find((item) => item.id === link.id);
    const point = cableLines(feature?.geometry)[link.lineIndex]?.[link.index];
    if (!point) continue;
    point[0] = lng;
    point[1] = lat;
    seen.add(feature.id);
  }
  for (const id of seen) paintCablePath(id);
}

function restoreCableLinks(edit) {
  if (!edit?.cableLinks?.length) return;
  const seen = new Set();
  for (const link of edit.cableLinks) {
    const feature = state.layerFeatures.find((item) => item.id === link.id);
    const point = cableLines(feature?.geometry)[link.lineIndex]?.[link.index];
    if (!point) continue;
    point[0] = link.original[0];
    point[1] = link.original[1];
    seen.add(feature.id);
  }
  for (const id of seen) paintCablePath(id);
}

function paintCablePath(id) {
  const feature = state.layerFeatures.find((item) => item.id === id);
  const path = document.querySelector(`#shape-layer [data-shape="shape-${id}"]`);
  if (path && feature?.geometry) path.setAttribute("d", geometryScreenPath(feature.geometry));
}

function geometryCenter(geometry) {
  const points = [];
  walkCoords(geometry.coordinates, (lng, lat) => points.push([lng, lat]));
  if (!points.length) return null;
  const lng = points.reduce((sum, point) => sum + point[0], 0) / points.length;
  const lat = points.reduce((sum, point) => sum + point[1], 0) / points.length;
  return { lng, lat };
}

function geometrySpan(geometry) {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  walkCoords(geometry.coordinates, (lng, lat) => {
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  });
  if (!Number.isFinite(minLng)) return 1;
  const lat = (minLat + maxLat) / 2;
  const width = (maxLng - minLng) * 111320 * Math.cos(lat * Math.PI / 180);
  const height = (maxLat - minLat) * 110540;
  return Math.max(width, height, 0.4);
}

function mapGeometry(geometry, visit) {
  const next = JSON.parse(JSON.stringify(geometry));
  const walk = (coords) => {
    if (!coords) return;
    if (Array.isArray(coords) && typeof coords[0] === "number") {
      const moved = visit(coords[0], coords[1]);
      coords[0] = moved[0];
      coords[1] = moved[1];
      return;
    }
    if (Array.isArray(coords)) coords.forEach(walk);
  };
  walk(next.coordinates);
  return next;
}

function translateGeometry(geometry, dLng, dLat) {
  return mapGeometry(geometry, (lng, lat) => [lng + dLng, lat + dLat]);
}

function scaleGeometry(geometry, factor) {
  const center = geometryCenter(geometry);
  if (!center) return geometry;
  return mapGeometry(geometry, (lng, lat) => [
    center.lng + (lng - center.lng) * factor,
    center.lat + (lat - center.lat) * factor
  ]);
}

async function beginMoveResize(id) {
  if (!(can("network", "edit") && can("network", "save"))) return;
  if (state.shapeEdit && !(await cancelShapeEdit())) return;
  const feature = state.layerFeatures.find((item) => item.id === id);
  if (!feature?.geometry) return;
  if (state.moveEdit && state.moveEdit.id !== id) cancelMoveEdit();
  if (state.moveEdit?.id === id) return;
  if (state.editOverlay) {
    state.editOverlay.setMap(null);
    state.editOverlay = null;
  }
  const geometry = JSON.parse(JSON.stringify(feature.geometry));
  const overlay = displayZoom() > 22 ? null : makeMoveOverlay(geometry);
  if (overlay) {
    overlay.shape.setMap(state.map);
    if (overlay.line) overlay.line.setMap(state.map);
  }
  state.moveEdit = {
    id,
    feature,
    original: JSON.parse(JSON.stringify(geometry)),
    geometry,
    overlay,
    drag: null,
    suppressClick: false
  };
  state.editingId = id;
  refreshNetwork();
}

function beginBoxSelect(event) {
  state.boxSelect = { x: event.clientX, y: event.clientY, moved: false };
  if (state.map) state.map.setOptions({ draggable: false });
  moveBoxSelect(event);
}

function moveBoxSelect(event) {
  const start = state.boxSelect;
  if (!start) return;
  const host = document.querySelector("main").getBoundingClientRect();
  const x1 = start.x - host.left;
  const y1 = start.y - host.top;
  const x2 = event.clientX - host.left;
  const y2 = event.clientY - host.top;
  if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) start.moved = true;
  const box = boxSelectRect();
  box.style.display = "block";
  box.style.left = `${Math.min(x1, x2)}px`;
  box.style.top = `${Math.min(y1, y2)}px`;
  box.style.width = `${Math.abs(x2 - x1)}px`;
  box.style.height = `${Math.abs(y2 - y1)}px`;
}

function finishBoxSelect(event) {
  const start = state.boxSelect;
  state.boxSelect = null;
  const box = document.getElementById("box-select");
  if (box) box.style.display = "none";
  if (state.map) state.map.setOptions({ draggable: extraScale() <= 1.001 });
  if (!start?.moved) return;
  state.suppressMapClick = true;
  const a = clientToLatLng(start.x, start.y);
  const b = clientToLatLng(event.clientX, event.clientY);
  const west = Math.min(a.lng, b.lng);
  const east = Math.max(a.lng, b.lng);
  const south = Math.min(a.lat, b.lat);
  const north = Math.max(a.lat, b.lat);
  const hits = state.layerFeatures.filter((feature) => state.visible[feature.xType] !== false && geometryHitsBox(feature.geometry, west, south, east, north));
  hits.sort((left, right) => (DRAW_RANK[left.xType] ?? 4) - (DRAW_RANK[right.xType] ?? 4) || objectLabel(left).localeCompare(objectLabel(right)));
  showMapSelection(hits);
}

function boxSelectRect() {
  let box = document.getElementById("box-select");
  if (box) return box;
  box = document.createElement("div");
  box.id = "box-select";
  document.querySelector("main").appendChild(box);
  return box;
}

function geometryHitsBox(geometry, west, south, east, north) {
  if (!geometry) return false;
  const inside = (lng, lat) => lng >= west && lng <= east && lat >= south && lat <= north;
  if (geometry.type === "Point") return inside(geometry.coordinates[0], geometry.coordinates[1]);
  const rings = geometry.type === "LineString" ? [geometry.coordinates]
    : geometry.type === "MultiLineString" || geometry.type === "Polygon" ? geometry.coordinates
    : geometry.type === "MultiPolygon" ? geometry.coordinates.flat()
    : [];
  const segments = [];
  for (const line of rings) {
    for (let i = 0; i < line.length; i += 1) {
      if (inside(line[i][0], line[i][1])) return true;
      if (i) segments.push([line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]]);
    }
  }
  if ((geometry.type === "Polygon" || geometry.type === "MultiPolygon") && [[west, south], [west, north], [east, south], [east, north]].some(([lng, lat]) => geometryContains(lng, lat, geometry))) return true;
  const edges = [[west, south, east, south], [east, south, east, north], [east, north, west, north], [west, north, west, south]];
  return segments.some((segment) => edges.some((edge) => segmentsCross(segment, edge)));
}

function segmentsCross(a, b) {
  const [x1, y1, x2, y2] = a;
  const [x3, y3, x4, y4] = b;
  const d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3);
  if (Math.abs(d) < 1e-15) return false;
  const t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d;
  const u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

function showMapSelection(features) {
  document.querySelectorAll("main .float-win.sel-win").forEach((win) => closeWindow(win));
  const rows = features.map((feature) => `<button type="button" class="sel-row" data-sel="${feature.id}">${menuIcon(feature.xType)}<span>${escapeHtml(objectLabel(feature))}</span></button>`).join("");
  openPanel(`Map Selection (${features.length})`, `
    <div class="sel-tools"><button type="button" data-sel-csv>CSV</button><button type="button" data-sel-kml>KML</button></div>
    <div class="sel-list">${rows || "<p class=\"hint\">No objects in this area.</p>"}</div>
  `);
  const win = $("float-panel");
  win.classList.add("sel-win");
  win._selection = features.slice();
  const chosen = () => win._selection;
  win.querySelector("[data-sel-csv]").onclick = () => downloadText("map-selection.csv", selectionCsv(chosen()), "text/csv");
  win.querySelector("[data-sel-kml]").onclick = () => downloadText("map-selection.kml", selectionKml(chosen()), "application/vnd.google-earth.kml+xml");
  win.querySelectorAll(".sel-row").forEach((row) => {
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const feature = chosen().find((item) => String(item.id) === row.dataset.sel);
      if (!feature) return;
      win.querySelectorAll(".sel-row").forEach((item) => item.classList.toggle("active", item === row));
      const center = geometryCenter(feature.geometry);
      const at = center ? new google.maps.LatLng(center.lat, center.lng) : state.map.getCenter();
      openMenu(event, [feature], at);
    });
  });
}

function selectionCsv(features) {
  const lines = ["Type,Name,Id,Latitude,Longitude"];
  features.forEach((feature) => {
    const center = geometryCenter(feature.geometry) || {};
    lines.push([label(feature.xType), feature.name || "", feature.id, center.lat ?? "", center.lng ?? ""].map(csvCell).join(","));
  });
  return lines.join("\n");
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll("\"", "\"\"")}"` : text;
}

function selectionKml(features) {
  const marks = features.map((feature) => {
    const name = escapeXml(objectLabel(feature));
    const geometry = kmlGeometry(feature.geometry);
    return `<Placemark><name>${name}</name>${geometry}</Placemark>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${marks}</Document></kml>`;
}

function kmlGeometry(geometry) {
  if (!geometry) return "";
  const coord = (point) => `${point[0]},${point[1]}`;
  if (geometry.type === "Point") return `<Point><coordinates>${coord(geometry.coordinates)}</coordinates></Point>`;
  if (geometry.type === "LineString") return `<LineString><coordinates>${geometry.coordinates.map(coord).join(" ")}</coordinates></LineString>`;
  if (geometry.type === "Polygon") return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${(geometry.coordinates[0] || []).map(coord).join(" ")}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
  const center = geometryCenter(geometry);
  return center ? `<Point><coordinates>${center.lng},${center.lat}</coordinates></Point>` : "";
}

function escapeXml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function downloadText(name, text, type) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

function pointAlong(path, fraction) {
  const points = path.map((coord) => ({ lng: Number(coord[0]), lat: Number(coord[1]) }));
  if (!points.length) return null;
  if (points.length === 1 || fraction <= 0) return points[0];
  const segment = (a, b) => Math.hypot((b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180) * 111320, (b.lat - a.lat) * 110540);
  const lengths = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const length = segment(points[i - 1], points[i]);
    lengths.push(length);
    total += length;
  }
  let remain = total * Math.min(1, Math.max(0, fraction));
  for (let i = 0; i < lengths.length; i += 1) {
    if (remain <= lengths[i] || i === lengths.length - 1) {
      const t = lengths[i] ? remain / lengths[i] : 0;
      return { lng: points[i].lng + (points[i + 1].lng - points[i].lng) * t, lat: points[i].lat + (points[i + 1].lat - points[i].lat) * t };
    }
    remain -= lengths[i];
  }
  return points[points.length - 1];
}

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

function downloadKmz(name, path, title) {
  const safe = String(title).replace(/[<>&]/g, "");
  const body = path.length > 1
    ? `<LineString><coordinates>${path.map((point) => `${point.lng},${point.lat},0`).join(" ")}</coordinates></LineString>`
    : `<Point><coordinates>${path[0] ? `${path[0].lng},${path[0].lat},0` : ""}</coordinates></Point>`;
  const file = new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${safe}</name><Placemark><name>${safe}</name>${body}</Placemark></Document></kml>`);
  const crc = crc32(file);
  const entry = new TextEncoder().encode("doc.kml");
  const local = new Uint8Array(30 + entry.length + file.length);
  const localView = new DataView(local.buffer);
  localView.setUint32(0, 0x04034b50, true);
  localView.setUint16(4, 20, true);
  localView.setUint32(14, crc, true);
  localView.setUint32(18, file.length, true);
  localView.setUint32(22, file.length, true);
  localView.setUint16(26, entry.length, true);
  local.set(entry, 30);
  local.set(file, 30 + entry.length);
  const central = new Uint8Array(46 + entry.length);
  const centralView = new DataView(central.buffer);
  centralView.setUint32(0, 0x02014b50, true);
  centralView.setUint16(4, 20, true);
  centralView.setUint16(6, 20, true);
  centralView.setUint32(16, crc, true);
  centralView.setUint32(20, file.length, true);
  centralView.setUint32(24, file.length, true);
  centralView.setUint16(28, entry.length, true);
  central.set(entry, 46);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, 1, true);
  endView.setUint16(10, 1, true);
  endView.setUint32(12, central.length, true);
  endView.setUint32(16, local.length, true);
  const zip = new Uint8Array(local.length + central.length + end.length);
  zip.set(local, 0);
  zip.set(central, local.length);
  zip.set(end, local.length + central.length);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([zip], { type: "application/vnd.google-earth.kmz" }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

function clientToLatLng(clientX, clientY) {
  const rect = state.map.getDiv().getBoundingClientRect();
  const latLng = latLngFromContainerPixel(clientX - rect.left, clientY - rect.top);
  return { lat: latLng.lat(), lng: latLng.lng() };
}

function hitsMoveShape(lat, lng, geometry) {
  if (!geometry) return false;
  if (geometry.type === "Polygon" || geometry.type === "MultiPolygon") return geometryContains(lng, lat, geometry);
  if (geometry.type === "LineString" || geometry.type === "MultiLineString") {
    return lineDistanceMeters(lng, lat, geometry) <= Math.max(metersPerPixel(lat) * 10, 0.4);
  }
  const center = geometryCenter(geometry);
  return Boolean(center) && distanceMeters(lat, lng, center.lat, center.lng) <= Math.max(metersPerPixel(lat) * 12, 0.6);
}

function startMoveDrag(at, shiftKey) {
  const edit = state.moveEdit;
  if (!edit) return;
  state.map.setOptions({ draggable: false });
  edit.drag = {
    lat: at.lat,
    lng: at.lng,
    geometry: JSON.parse(JSON.stringify(edit.geometry)),
    shift: Boolean(shiftKey),
    moved: false
  };
  if (!edit.cableLinks) captureCableLinks(edit);
}

function moveDrag(at, shiftKey) {
  const edit = state.moveEdit;
  if (!edit?.drag) return;
  const shift = Boolean(shiftKey);
  if (shift !== edit.drag.shift) {
    edit.drag.lat = at.lat;
    edit.drag.lng = at.lng;
    edit.drag.geometry = JSON.parse(JSON.stringify(edit.geometry));
    edit.drag.shift = shift;
  }
  const moved = distanceMeters(at.lat, at.lng, edit.drag.lat, edit.drag.lng) > 0.02;
  if (moved) edit.drag.moved = true;
  let next = edit.drag.geometry;
  if (shift) {
    const rise = (at.lat - edit.drag.lat) * 110540;
    const span = geometrySpan(edit.drag.geometry);
    const factor = Math.max(0.15, Math.min(40, 2 ** (rise / Math.max(span * 0.55, 0.4))));
    if (span * factor <= 240) next = scaleGeometry(edit.drag.geometry, factor);
  } else {
    next = translateGeometry(edit.drag.geometry, at.lng - edit.drag.lng, at.lat - edit.drag.lat);
  }
  edit.geometry = next;
  edit.feature.geometry = next;
  const center = geometryCenter(next);
  if (center) edit.feature.centroid = center;
  applyCableLinks(edit);
  showMoveOverlay(edit.overlay, next);
  if (displayZoom() > 22) drawShapeLayer();
}

function endMoveDrag() {
  const edit = state.moveEdit;
  if (!edit?.drag) return;
  edit.suppressClick = edit.drag.moved;
  edit.drag = null;
  if (state.map) state.map.setOptions({ draggable: extraScale() <= 1.001 });
  if (displayZoom() > 22) drawShapeLayer();
}

async function saveMoveEdit() {
  const edit = state.moveEdit;
  if (!edit) return;
  try {
    await api(`/api/features/${edit.id}`, {
      method: "PUT",
      body: JSON.stringify({ geometry: edit.geometry })
    });
    const cableIds = [...new Set((edit.cableLinks || []).map((link) => link.id))];
    for (const cableId of cableIds) {
      const cable = state.layerFeatures.find((item) => item.id === cableId);
      if (!cable?.geometry) continue;
      const moved = (edit.cableLinks || []).some((link) => {
        if (link.id !== cableId) return false;
        const point = cableLines(cable.geometry)[link.lineIndex]?.[link.index];
        return point && (point[0] !== link.original[0] || point[1] !== link.original[1]);
      });
      if (!moved) continue;
      await api(`/api/features/${cableId}`, {
        method: "PUT",
        body: JSON.stringify({ geometry: cable.geometry })
      });
    }
    clearMoveOverlay(edit.overlay);
    state.moveEdit = null;
    state.editingId = null;
    state.layerKey = "";
    state.layerStamp = (state.layerStamp || 0) + 1;
    refreshNetwork();
    toast("Save Successful");
    loadFeatures();
  } catch (error) {
    toast(error.message || "The move was not saved.");
  }
}

function cancelMoveEdit() {
  const edit = state.moveEdit;
  if (!edit) return;
  restoreCableLinks(edit);
  edit.feature.geometry = edit.original;
  const center = geometryCenter(edit.original);
  if (center) edit.feature.centroid = center;
  clearMoveOverlay(edit.overlay);
  state.moveEdit = null;
  if (state.editingId === edit.id) state.editingId = null;
  if (state.map) state.map.setOptions({ draggable: extraScale() <= 1.001 });
  state.layerStamp = (state.layerStamp || 0) + 1;
  refreshNetwork();
}

function overlayToGeometry(overlay, type) {
  if (overlay.getPath && (type === "LineString" || type === "MultiLineString")) {
    return { type: "LineString", coordinates: pathToCoords(overlay.getPath()) };
  }
  const paths = overlay.getPaths ? overlay.getPaths() : null;
  if (!paths) return null;
  const rings = [];
  for (let i = 0; i < paths.getLength(); i += 1) rings.push(closeRing(pathToCoords(paths.getAt(i))));
  return { type: "Polygon", coordinates: rings };
}

function pathToCoords(path) {
  const coords = [];
  for (let i = 0; i < path.getLength(); i += 1) {
    const point = path.getAt(i);
    coords.push([point.lng(), point.lat()]);
  }
  return coords;
}

function closeRing(coords) {
  if (!coords.length) return coords;
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) coords.push([...first]);
  return coords;
}

async function zoomToFeature(id) {
  const feature = await api(`/api/features/${id}`);
  const bounds = boundsOf(feature.geometry);
  if (bounds && feature.geometry.type !== "Point") state.map.fitBounds(bounds);
  else state.map.setCenter(feature.centroid);
  if (state.map.getZoom() < 18) state.map.setZoom(18);
  state.selectedId = id;
  dropPin(feature.centroid);
}

async function removeFeature(id) {
  if (!can("network", "delete")) return;
  const title = $("save-ask-title");
  const yes = $("save-ask-yes");
  const no = $("save-ask-no");
  const previousTitle = title.textContent;
  const previousYes = yes.textContent;
  const previousNo = no.textContent;
  title.textContent = "Delete Confirmation";
  yes.textContent = "Delete";
  no.textContent = "Cancel";
  let confirmed = false;
  const pressDelete = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    yes.click();
  };
  yes.addEventListener("pointerdown", pressDelete);
  try {
    confirmed = await askSave("Are you sure you want to delete this object? This action cannot be undone.");
  } finally {
    yes.removeEventListener("pointerdown", pressDelete);
    title.textContent = previousTitle;
    yes.textContent = previousYes;
    no.textContent = previousNo;
  }
  if (!confirmed) return;
  try {
    await api(`/api/features/${id}`, { method: "DELETE" });
  } catch (error) {
    toast(error.message || "Could not delete this object");
    return;
  }
  state.layerFeatures = state.layerFeatures.filter((feature) => String(feature.id) !== String(id));
  state.layerKey = "";
  state.layerStamp = (state.layerStamp || 0) + 1;
  state.paintSig = "";
  document.querySelectorAll(`[data-shape="shape-${id}"], [data-shape="label-${id}"], [data-for="shape-${id}"]`).forEach((node) => node.remove());
  if (state.selectedId === id) state.selectedId = null;
  forgetSelectedFeature(id);
  closePanel();
  if (document.getElementById("shape-canvas")) drawPaneCanvas();
  else refreshNetwork();
  loadFeatures();
}

function forgetSelectedFeature(id) {
  document.querySelectorAll("main .float-win.sel-win").forEach((win) => {
    if (!Array.isArray(win._selection)) return;
    const next = win._selection.filter((feature) => String(feature.id) !== String(id));
    if (next.length === win._selection.length) return;
    win._selection = next;
    const title = win.querySelector("h2");
    if (title) title.textContent = `Map Selection (${next.length})`;
    win.querySelector(`[data-sel="${id}"]`)?.remove();
    const list = win.querySelector(".sel-list");
    if (list && !next.length) list.innerHTML = "<p class=\"hint\">No objects in this area.</p>";
  });
}

function startDraw(xType) {
  if (!can("network", "create")) return;
  setDrawMode(xType);
  if (state.clickMark) {
    state.clickMark.setMap(null);
    state.clickMark = null;
  }
}

function toLatLng(value) {
  if (!value) return null;
  if (typeof value.lat === "function" && typeof value.lng === "function") return { lat: value.lat(), lng: value.lng() };
  if (Number.isFinite(Number(value.lat)) && Number.isFinite(Number(value.lng))) return { lat: Number(value.lat), lng: Number(value.lng) };
  return null;
}

function addLinked(parent, xType, latLng) {
  state.createParent = parent;
  const loc = toLatLng(latLng) || (parent?.centroid ? { lat: parent.centroid.lat, lng: parent.centroid.lng } : null);
  const kind = DRAW_KIND[xType];
  if (kind === "line" || kind === "polygon") {
    startDraw(xType, loc ? new google.maps.LatLng(loc.lat, loc.lng) : null);
    return;
  }
  if (!loc) {
    startDraw(xType);
    return;
  }
  const here = new google.maps.LatLng(loc.lat, loc.lng);
  const geometry = symbolGeometry(xType, here);
  saveDrawn(xType, geometry);
}

function linkProperties(parent, childType) {
  if (!parent) return {};
  const sourceId = parent.sourceId;
  const props = {};
  if (parent.xType === "bdg") {
    props.buildingid = sourceId;
    if (["sp", "tp", "cab", "ap"].includes(childType)) {
      props.x_table = "building";
      props.x_id = sourceId;
    }
  }
  if (parent.xType === "ap") {
    props.access_pointid = sourceId;
    if (["sp", "tp", "cab"].includes(childType)) {
      props.x_table = "access_point";
      props.x_id = sourceId;
    }
  }
  if (parent.xType === "sp" && childType === "cab") {
    props.x_table = "enclosure";
    props.x_id = sourceId;
  }
  if (parent.xType === "pole") props.poleid = sourceId;
  if (parent.name) props.locationxobject = parent.name;
  return props;
}

function setDrawMode(mode) {
  state.drawMode = mode;
  state.draft = [];
  state.cursor = null;
  clearDrawPreview();
  const drawing = mode !== "select";
  state.map.setOptions({
    disableDoubleClickZoom: drawing,
    draggableCursor: drawing ? "crosshair" : "default",
    draggingCursor: "default"
  });
}

function clearDrawPreview() {
  if (state.preview) state.preview.setMap(null);
  state.preview = null;
  (state.draftMarkers || []).forEach((marker) => marker.setMap(null));
  state.draftMarkers = [];
  if (state.cursorMarker) state.cursorMarker.setMap(null);
  (state.alignLines || []).forEach((line) => line.setMap(null));
  state.alignLines = [];
  const hint = $("draw-hint");
  if (hint) hint.hidden = true;
}

function placeDrawHint(domEvent) {
  const hint = $("draw-hint");
  if (!hint) return;
  const kind = DRAW_KIND[state.drawMode];
  const show = kind === "polygon" || kind === "line" || kind === "square" || kind === "point";
  hint.hidden = !show;
  if (kind === "polygon") hint.innerHTML = "click points for the shape<br>click the first point to finish";
  if (kind === "line") hint.innerHTML = "click points for the line<br>double click the last point to finish";
  if (kind === "square" || kind === "point") hint.innerHTML = "click point<br>or press ESC to cancel";
  if (!show || !domEvent) return;
  const host = document.querySelector("main").getBoundingClientRect();
  hint.style.left = `${domEvent.clientX - host.left + 18}px`;
  hint.style.top = `${domEvent.clientY - host.top + 16}px`;
}

function draftVertexIcon() {
  return {
    path: google.maps.SymbolPath.CIRCLE,
    scale: 3.2,
    fillColor: "#1a73e8",
    fillOpacity: 1,
    strokeColor: "#1a73e8",
    strokeWeight: 1
  };
}

function metersPerPixel(lat) {
  const zoom = state.map?.getZoom() || 18;
  return 156543.03392 * Math.cos(lat * Math.PI / 180) / (2 ** zoom);
}

function dropDoubleClickPoint() {
  if (state.draft.length < 2) return;
  const last = state.draft[state.draft.length - 1];
  const prev = state.draft[state.draft.length - 2];
  if (distanceMeters(last.lat(), last.lng(), prev.lat(), prev.lng()) < 1.5) state.draft.pop();
}

function nearFirstPoint(latLng) {
  if (!latLng || state.draft.length < 3 || !state.map) return false;
  const first = state.draft[0];
  const lat = typeof latLng.lat === "function" ? latLng.lat() : latLng.lat;
  const lng = typeof latLng.lng === "function" ? latLng.lng() : latLng.lng;
  return distanceMeters(lat, lng, first.lat(), first.lng()) <= metersPerPixel(lat) * 16;
}

function alignCursor(cursor, committed) {
  if (!cursor || !committed.length) return { ...cursor, latLine: false, lngLine: false };
  const tol = metersPerPixel(cursor.lat) * 10;
  let lat = cursor.lat;
  let lng = cursor.lng;
  let latLine = false;
  let lngLine = false;
  for (const point of committed) {
    if (!latLine && distanceMeters(cursor.lat, point.lng, point.lat, point.lng) <= tol) {
      lat = point.lat;
      latLine = true;
    }
    if (!lngLine && distanceMeters(point.lat, cursor.lng, point.lat, point.lng) <= tol) {
      lng = point.lng;
      lngLine = true;
    }
  }
  return { lat, lng, latLine, lngLine };
}

function addDraftPoint(latLng) {
  const kind = DRAW_KIND[state.drawMode];
  if (kind === "point" || kind === "square") {
    const geometry = symbolGeometry(state.drawMode, latLng);
    const drawn = state.drawMode;
    setDrawMode("select");
    saveDrawn(drawn, geometry);
    return;
  }
  if (kind === "polygon" && nearFirstPoint(latLng)) {
    finishDraft();
    return;
  }
  if (state.draft.length) {
    const last = state.draft[state.draft.length - 1];
    if (distanceMeters(latLng.lat(), latLng.lng(), last.lat(), last.lng()) < 0.6) return;
  }
  state.draft.push(latLng);
  drawPreview();
}

function drawPreview() {
  const kind = DRAW_KIND[state.drawMode];
  const committed = state.draft.map((point) => ({ lat: point.lat(), lng: point.lng() }));
  const rawCursor = state.cursor ? { lat: state.cursor.lat(), lng: state.cursor.lng() } : null;
  const aligned = rawCursor ? alignCursor(rawCursor, committed) : null;
  const cursor = aligned ? { lat: aligned.lat, lng: aligned.lng } : null;
  const closing = kind === "polygon" && cursor && nearFirstPoint(cursor);
  const first = committed[0];
  const last = committed[committed.length - 1];
  const awayFromLast = cursor && last && distanceMeters(cursor.lat, cursor.lng, last.lat, last.lng) > 0.4;
  const liveCursor = closing && first ? first : cursor;
  const live = !committed.length
    ? []
    : (awayFromLast || closing) && liveCursor ? [...committed, liveCursor] : committed;
  const wantPolygon = kind === "polygon" && live.length >= 3;
  const previewIsPolygon = state.preview && typeof state.preview.getPaths === "function";
  if (!live.length) {
    if (state.preview) state.preview.setMap(null);
    state.preview = null;
  } else if (wantPolygon) {
    if (!previewIsPolygon) {
      if (state.preview) state.preview.setMap(null);
      state.preview = new google.maps.Polygon({
        map: state.map,
        paths: live,
        strokeColor: "#1a73e8",
        strokeWeight: 2,
        fillColor: "#cfd3d8",
        fillOpacity: 0.62,
        clickable: false,
        zIndex: 30
      });
    } else {
      state.preview.setPath(live);
    }
  } else if (previewIsPolygon || !state.preview) {
    if (state.preview) state.preview.setMap(null);
    state.preview = new google.maps.Polyline({
      map: state.map,
      path: live,
      strokeColor: state.drawMode === "cab" ? CABLE_CORE_COLOR["12C"] : "#1a73e8",
      strokeWeight: 2,
      clickable: false,
      zIndex: 30
    });
  } else {
    state.preview.setPath(live);
  }
  const cursorDot = cursor && (!last || awayFromLast) ? cursor : null;
  syncDraftMarkers(committed, cursorDot);
  drawAlignment(committed, cursor);
}

function drawAlignment(committed, cursor) {
  const building = state.drawMode === "bdg";
  if (!committed.length || !cursor || !state.map?.getBounds()) {
    (state.alignLines || []).forEach((line) => line.setMap(null));
    state.alignLines = [];
    return;
  }
  const bounds = state.map.getBounds();
  const ne = bounds.getNorthEast();
  const sw = bounds.getSouthWest();
  const guides = [
    [{ lat: cursor.lat, lng: sw.lng() }, { lat: cursor.lat, lng: ne.lng() }],
    [{ lat: sw.lat(), lng: cursor.lng }, { lat: ne.lat(), lng: cursor.lng }]
  ];
  if (building && state.alignLines?.length === 2 && state.alignLines[0].get("strokeOpacity") === 0) {
    state.alignLines[0].setPath(guides[0]);
    state.alignLines[1].setPath(guides[1]);
    return;
  }
  (state.alignLines || []).forEach((line) => line.setMap(null));
  const dash = {
    path: "M 0,-1 0,1",
    strokeOpacity: 1,
    strokeColor: "#e8a020",
    strokeWeight: 2,
    scale: 2
  };
  state.alignLines = guides.map((path) => new google.maps.Polyline(building ? {
    map: state.map,
    path,
    strokeOpacity: 0,
    icons: [{ icon: dash, offset: "0", repeat: "12px" }],
    clickable: false,
    zIndex: 29
  } : {
    map: state.map,
    path,
    strokeColor: "#e6b800",
    strokeOpacity: 0.95,
    strokeWeight: 1.5,
    clickable: false,
    zIndex: 29
  }));
}

function syncDraftMarkers(committed, cursor) {
  if (!state.draftMarkers) state.draftMarkers = [];
  while (state.draftMarkers.length > committed.length) state.draftMarkers.pop().setMap(null);
  committed.forEach((point, index) => {
    if (!state.draftMarkers[index]) {
      state.draftMarkers[index] = new google.maps.Marker({
        map: state.map,
        icon: draftVertexIcon(),
        clickable: false,
        zIndex: 41
      });
    }
    state.draftMarkers[index].setPosition(point);
  });
  if (!cursor) {
    if (state.cursorMarker) state.cursorMarker.setMap(null);
    return;
  }
  if (!state.cursorMarker) {
    state.cursorMarker = new google.maps.Marker({
      map: state.map,
      icon: draftVertexIcon(),
      clickable: false,
      zIndex: 42
    });
  }
  state.cursorMarker.setPosition(cursor);
  state.cursorMarker.setMap(state.map);
}

let drawSaveLock = false;

function toast(message) {
  let note = $("map-toast");
  if (!note) {
    note = document.createElement("div");
    note.id = "map-toast";
    document.querySelector("main").appendChild(note);
  }
  note.textContent = message;
  note.classList.toggle("warn", message === "Draw canceled");
  note.hidden = false;
  clearTimeout(note._timer);
  note._timer = setTimeout(() => { note.hidden = true; }, 2200);
}

async function saveDrawn(xType, geometry, savedDraft = null) {
  if (drawSaveLock || !can("network", "create") || !state.network) return;
  drawSaveLock = true;
  const parent = state.createParent;
  try {
    const created = await api("/api/features", {
      method: "POST",
      body: JSON.stringify({
        networkId: state.network.id,
        xType,
        geometry,
        properties: {
          ...linkProperties(parent, xType),
          ...(xType === "bdg" ? { clli: "unk", traffic: "unk" } : {})
        },
        style: xType === "tp"
          ? { ...(state.styles.tp || {}), fill: "#0000FF" }
          : xType === "cab"
            ? { ...(state.styles.cab || { kind: "line", weight: 2 }), stroke: CABLE_CORE_COLOR["12C"] }
            : { ...(state.styles[xType] || {}) }
      })
    });
    state.createParent = null;
    state.selectedId = created.id;
    await loadFeatures();
    toast("Save Successful");
  } catch (error) {
    if (savedDraft && savedDraft.length) {
      setDrawMode(xType);
      state.draft = savedDraft;
      drawPreview();
    }
    toast(error.message || "The drawing was not saved.");
  } finally {
    drawSaveLock = false;
  }
}

function finishDraft() {
  const kind = DRAW_KIND[state.drawMode];
  const points = state.draft.map((point) => [point.lng(), point.lat()]);
  if (kind === "line" && points.length < 2) return;
  if (kind === "polygon" && points.length < 3) return;
  const geometry = kind === "line"
    ? { type: "LineString", coordinates: snapLine(points) }
    : { type: "Polygon", coordinates: [closeRing(points)] };
  const xType = state.drawMode;
  const savedDraft = state.draft.slice();
  setDrawMode("select");
  saveDrawn(xType, geometry, savedDraft);
}

function snapLine(points) {
  const snapped = points.map((point) => [...point]);
  if (state.drawMode === "cab") return snapped;
  snapped[0] = snapToFeature(snapped[0]);
  snapped[snapped.length - 1] = snapToFeature(snapped[snapped.length - 1]);
  return snapped;
}

function snapToFeature(point) {
  let best = null;
  let bestDistance = 18;
  for (const feature of state.layerFeatures) {
    if (!["ap", "sp", "tp", "bdg", "pole"].includes(feature.xType)) continue;
    const target = feature.centroid;
    if (!target) continue;
    const meters = distanceMeters(point[1], point[0], target.lat, target.lng);
    if (meters < bestDistance) {
      bestDistance = meters;
      best = [target.lng, target.lat];
    }
  }
  return best || point;
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const earth = 6371000;
  const p1 = lat1 * Math.PI / 180;
  const p2 = lat2 * Math.PI / 180;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(a));
}

function symbolGeometry(xType, latLng) {
  if (xType === "sp") return regularPolygon(latLng, 1, 8);
  if (xType === "tp") return rectangleGeometry(latLng, 2.5, 1.25);
  if (DRAW_KIND[xType] === "square") return squareGeometry(latLng, PLACE_HALF_METERS[xType] || 2);
  return { type: "Point", coordinates: [latLng.lng(), latLng.lat()] };
}

function regularPolygon(latLng, radius, sides) {
  const lat = latLng.lat();
  const lng = latLng.lng();
  const ring = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = (Math.PI * 2 * i) / sides;
    const east = Math.cos(angle) * radius;
    const north = Math.sin(angle) * radius;
    ring.push([
      lng + east / (111320 * Math.cos(lat * Math.PI / 180)),
      lat + north / 110540
    ]);
  }
  ring.push([...ring[0]]);
  return { type: "Polygon", coordinates: [ring] };
}

function rectangleGeometry(latLng, halfWidth, halfHeight) {
  const lat = latLng.lat();
  const lng = latLng.lng();
  const dLat = halfHeight / 110540;
  const dLng = halfWidth / (111320 * Math.cos(lat * Math.PI / 180));
  return {
    type: "Polygon",
    coordinates: [[
      [lng - dLng, lat - dLat], [lng + dLng, lat - dLat], [lng + dLng, lat + dLat],
      [lng - dLng, lat + dLat], [lng - dLng, lat - dLat]
    ]]
  };
}

function squareGeometry(latLng, meters) {
  const lat = latLng.lat();
  const lng = latLng.lng();
  const dLat = meters / 111320;
  const dLng = meters / (111320 * Math.cos(lat * Math.PI / 180));
  return {
    type: "Polygon",
    coordinates: [[
      [lng - dLng, lat - dLat], [lng + dLng, lat - dLat], [lng + dLng, lat + dLat],
      [lng - dLng, lat + dLat], [lng - dLng, lat - dLat]
    ]]
  };
}

function openCreate(xType, geometry, parent = state.createParent) {
  const style = { ...(state.styles[xType] || {}) };
  const linked = linkProperties(parent, xType);
  const draft = {
    xType,
    typeLabel: label(xType),
    name: linked.locationxobject ? `${label(xType)} at ${linked.locationxobject}` : "",
    properties: { ...linked, name: linked.locationxobject ? `${label(xType)} at ${linked.locationxobject}` : "" },
    style
  };
  const fields = fieldsFor(draft);
  openPanel(`New ${label(xType)}`, `
    <form id="create-form" class="identify">
      ${parent ? `<p class="hint">Linked to ${escapeHtml(parent.typeLabel || label(parent.xType))} — ${escapeHtml(parent.name || parent.sourceId || "")}</p>` : ""}
      <table class="attr-table">
        <tbody>
          ${fields.map((field) => `
            <tr>
              <th>${escapeHtml(field.caption)}</th>
              <td>${fieldEditor(field)}</td>
            </tr>`).join("")}
          <tr><th>Stroke</th><td><input name="styleStroke" type="color" value="${escapeHtml(style.stroke || "#0B5394")}"></td></tr>
          ${style.fill ? `<tr><th>Fill</th><td><input name="styleFill" type="color" value="${escapeHtml(style.fill)}"></td></tr>` : ""}
        </tbody>
      </table>
      <div class="panel-actions"><button class="primary" type="submit">Create</button></div>
    </form>`);
  $("create-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const properties = { ...linked };
    for (const field of fields) properties[field.name] = form.get(field.name);
    const nextStyle = { ...style, stroke: form.get("styleStroke") || style.stroke };
    if (form.get("styleFill")) nextStyle.fill = form.get("styleFill");
    const created = await api("/api/features", {
      method: "POST",
      body: JSON.stringify({ networkId: state.network.id, xType, name: properties.name, geometry, properties, style: nextStyle })
    });
    state.createParent = null;
    state.selectedId = created.id;
    closePanel();
    if (state.map.getZoom() < 17) state.map.setZoom(17);
    state.map.panTo(created.centroid);
    loadFeatures();
    openFeature(created.id, false, parent ? [parent] : []);
  };
}

function ispTypeCatalog(kind) {
  if (kind === "Rack") return { objectType: "Rack Type", selectedKey: "Rack Type" };
  if (kind === "Equipment") return { objectType: "Equipment Type", selectedKey: "Equipment Type" };
  return null;
}

function selectedIspType(kind) {
  const spec = ispTypeCatalog(kind);
  if (!spec) return { ready: true, typeId: null };
  const selectedName = (state.settings.defaultTypes || {})[spec.selectedKey] || "";
  const options = materialTypeChoices(spec.objectType).filter((item) => item.value !== "");
  if (selectedName) {
    const match = options.find((item) => item.label === selectedName || item.value === selectedName);
    if (match) return { ready: true, typeId: match.value, label: match.label };
  }
  return { ready: false, options, objectType: spec.objectType };
}

async function createIspChild(parent, kind, typeId) {
  const created = await api(`/api/features/${parent.id}/isp`, {
    method: "POST",
    body: JSON.stringify({ kind, typeId: typeId || null })
  });
  toast(created.message || `${kind} created`);
  await openFeature(created.id, true, [parent]);
}

function addChildRecord(parent, kind) {
  if (!can("network", "create")) return;
  const pending = selectedIspType(kind);
  if (pending.ready) {
    createIspChild(parent, kind, pending.typeId).catch((error) => {
      toast(error.message || `Failed to create ${kind.toLowerCase()}`);
    });
    return;
  }
  openPanel(`Select ${pending.objectType}`, `
    <form id="isp-type-form">
      <p class="hint">OSPInsight opens a type selector before creating a ${escapeHtml(kind.toLowerCase())}.</p>
      <div class="form-row"><label>${escapeHtml(pending.objectType)}</label>
        <select name="typeId">
          <option value="">(No Assigned Type)</option>
          ${pending.options.map((item) => `<option value="${escapeHtml(item.value)}">${escapeHtml(item.label)}</option>`).join("")}
        </select>
      </div>
      <div class="panel-actions"><button class="primary" type="submit">Create ${escapeHtml(kind)}</button></div>
    </form>`);
  $("isp-type-form").onsubmit = async (event) => {
    event.preventDefault();
    const typeId = new FormData(event.target).get("typeId");
    try {
      await createIspChild(parent, kind, typeId);
    } catch (error) {
      toast(error.message || `Failed to create ${kind.toLowerCase()}`);
    }
  };
}

function addSplitter(feature) {
  const types = state.catalog.filter((item) => item.object_type === "PON Splitter Type");
  openPanel("Add splitter", `
    <form id="splitter-form">
      ${row("Name", "name", "", true)}
      <div class="form-row"><label>Type</label>
        <select name="type">${types.map((item) => `<option>${escapeHtml(item.name)}</option>`).join("") || "<option>1x8 Splitter</option>"}</select>
      </div>
      ${row("Comments", "comments", "", true)}
      <div class="panel-actions"><button class="primary" type="submit">Save</button></div>
    </form>`);
  $("splitter-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    await api("/api/catalog", {
      method: "POST",
      body: JSON.stringify({
        networkId: state.network.id,
        category: "splitter",
        objectType: "PON Splitter Type",
        name: form.get("name") || form.get("type"),
        properties: { spliceId: feature.id, enclosureid: feature.sourceId, type: form.get("type"), comments: form.get("comments") }
      })
    });
    await api("/api/notes", {
      method: "POST",
      body: JSON.stringify({
        networkId: state.network.id,
        featureId: feature.id,
        title: `Splitter: ${form.get("name") || form.get("type")}`,
        body: form.get("comments") || form.get("type")
      })
    });
    openSpliceKey(feature.id);
  };
}

function openSplitterEditor(featureId) {
  const splice = state.spliceKey?.splice;
  const types = splitterTypeOptions();
  const splitterIdOf = (name) => {
    const match = String(name || "").match(/\((\d+)\)\s*$/);
    return match ? match[1] : "";
  };
  const displayName = (name, splitterId) => {
    const short = splitterShortName(name);
    return splitterId ? `${short} (${splitterId})` : short;
  };
  const listed = [];
  const seen = new Set();
  for (const item of state.catalog || []) {
    if (item.category !== "splitter" || item.object_type !== "PON Splitter") continue;
    if (String(item.properties?.spliceId) !== String(featureId)) continue;
    const splitterId = String(item.properties?.splitterId || item.id);
    const name = displayName(item.name, splitterId);
    listed.push({ name, id: String(item.id), visibleId: splitterId, count: Number(item.properties?.capacity) || splitterCapacity(item) || 0, stored: true });
    seen.add(splitterId);
    seen.add(String(item.name));
  }
  for (const card of (state.spliceKey?.cards || []).filter((item) => item.kind === "splitter")) {
    const raw = String(card.name || "");
    let splitterId = splitterIdOf(raw);
    if (!splitterId && /^\d+$/.test(raw)) splitterId = raw;
    if (seen.has(raw) || (splitterId && seen.has(splitterId))) continue;
    const outs = Math.max(0, (Number(card.count) || 0) - 1);
    const name = /splitter/i.test(raw)
      ? raw
      : (splitterId && outs > 0 ? `1x${outs} Splitter (${splitterId})` : raw);
    listed.push({ name, id: splitterId, visibleId: splitterId, count: card.count, stored: false, cardName: raw });
    if (splitterId) seen.add(splitterId);
  }
  const rowHtml = (name, visibleId, rowId) => `<tr data-id="${escapeHtml(rowId)}" class="">
    <td>${escapeHtml(name)}</td>
    <td>${escapeHtml(visibleId)}</td>
    <td><button type="button" class="pon-x" title="Delete">×</button></td>
  </tr>`;
  const titleName = String(splice?.name || "Splice").toUpperCase();
  openPanel(`${titleName} - SPLITTER EDITOR`, `
    <div class="sk-pon">
      <div class="sk-osp-toolbar">
        <button type="button" id="pon-save" class="sk-icon" title="Save" aria-label="Save"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7l-4-4zm-5 16a3 3 0 1 1 0-6 3 3 0 0 1 0 6zM6 5h9v4H6V5z"/></svg></button>
        <button type="button" id="pon-delete" class="sk-icon" title="Delete" aria-label="Delete"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M6 7h12l-1 14H7L6 7zm3-3h6l1 2H8l1-2z"/></svg></button>
      </div>
      <form id="splitter-form" class="sk-pon-add">
        <label>Splitter Type</label>
        <select name="type">${types.map((item) => `<option value="${item.id}">${escapeHtml(`${splitterShortName(item.name)}(${item.properties?.xId ?? item.id})`)}</option>`).join("") || `<option value="">No splitter types</option>`}</select>
        <button type="submit">Add</button>
      </form>
      <table class="attr-table sk-conn-table">
        <thead><tr><th>Name</th><th>ID</th><th></th></tr></thead>
        <tbody id="pon-rows">${listed.map((item) => rowHtml(item.name, item.visibleId || item.id, item.id)).join("")}</tbody>
      </table>
    </div>`);
  $("float-panel").classList.add("sk-pon-win");
  let selectedId = "";
  const paintSelection = () => {
    document.querySelectorAll("#pon-rows tr").forEach((row) => row.classList.toggle("selected", row.dataset.id === selectedId && selectedId !== ""));
  };
  const selectRow = (row) => {
    selectedId = row?.dataset.id || "";
    paintSelection();
  };
  const removeSplitter = async (splitterId) => {
    if (!splitterId) return;
    const title = $("save-ask-title");
    const previous = title.textContent;
    title.textContent = "M Insight";
    let confirmed = false;
    try {
      confirmed = await askSave("Are you sure you want to remove this splitter?");
    } finally {
      title.textContent = previous;
    }
    if (!confirmed) return;
    const row = document.querySelector(`#pon-rows tr[data-id="${splitterId}"]`);
    row?.remove();
    if (selectedId === String(splitterId)) selectedId = "";
    const index = listed.findIndex((item) => String(item.id) === String(splitterId));
    const item = index >= 0 ? listed[index] : null;
    if (index >= 0) listed.splice(index, 1);
    if (item?.stored) {
      await api(`/api/catalog/${splitterId}`, { method: "DELETE" });
      state.catalog = (state.catalog || []).filter((entry) => String(entry.id) !== String(splitterId));
    }
    if (state.spliceKey?.cards) {
      state.spliceKey.cards = state.spliceKey.cards.filter((card) => {
        const raw = String(card.name || "");
        return raw !== item?.cardName && raw !== item?.name && splitterIdOf(raw) !== String(splitterId) && raw !== String(splitterId);
      });
    }
    if (!item?.stored && item?.cardName) {
      await api(`/api/features/${featureId}/splice-key`, {
        method: "PUT",
        body: JSON.stringify({ removeSplitters: [item.cardName] })
      });
    }
    state.spliceEditorSync?.remove(item?.cardName || item?.name || String(splitterId));
  };
  document.querySelectorAll("#pon-rows tr").forEach((row) => {
    row.onclick = () => selectRow(row);
    row.querySelector(".pon-x").onclick = (event) => {
      event.stopPropagation();
      removeSplitter(row.dataset.id);
    };
  });
  $("pon-delete").onclick = () => removeSplitter(selectedId);
  $("pon-save").onclick = () => toast(listed.some((item) => !item.id) ? "Save Successful" : "There are no changes that need to be saved.");
  $("splitter-form").onsubmit = (event) => {
    event.preventDefault();
    const type = types.find((item) => String(item.id) === String(new FormData(event.target).get("type")));
    if (!type) {
      toast("Invalid type selected");
      return;
    }
    const short = splitterShortName(type.name);
    const body = document.getElementById("pon-rows");
    const row = document.createElement("tr");
    row.innerHTML = `<td>${escapeHtml(short)}</td><td></td><td><button type="button" class="pon-x" title="Delete" disabled>×</button></td>`;
    body.appendChild(row);
    row.onclick = () => selectRow(row);
    const entry = { name: short, id: "", count: type.capacity, stored: true };
    listed.push(entry);
    api("/api/catalog", {
      method: "POST",
      body: JSON.stringify({
        networkId: state.network.id,
        category: "splitter",
        objectType: "PON Splitter",
        name: short,
        properties: {
          spliceId: featureId,
          enclosureId: splice?.id,
          enclosureid: splice?.sourceId || "",
          type: type.name,
          typeId: type.properties?.xId ?? type.id,
          capacity: type.capacity,
          instance: true
        }
      })
    }).then((created) => {
      const label = created.name;
      const visibleId = String(created.properties?.splitterId || created.id);
      entry.id = String(created.id);
      entry.name = label;
      row.dataset.id = String(created.id);
      row.children[0].textContent = label;
      row.children[1].textContent = visibleId;
      row.querySelector(".pon-x").disabled = false;
      row.querySelector(".pon-x").onclick = (click) => {
        click.stopPropagation();
        removeSplitter(String(created.id));
      };
      state.catalog.push(created);
      state.spliceEditorSync?.add({
        id: visibleId,
        kind: "splitter",
        count: type.capacity,
        featureId: null,
        label
      });
      if (state.spliceKey) {
        const cards = state.spliceKey.cards || (state.spliceKey.cards = []);
        cards.push({ kind: "splitter", name: visibleId, locateId: "null", seq: "null", count: type.capacity, ports: [] });
      }
    }).catch((error) => {
      row.remove();
      listed.splice(listed.indexOf(entry), 1);
      toast(error.message || "Could not add this splitter");
    });
  };
}

async function showOnMap(id) {
  await zoomToFeature(id);
  state.selectedId = id;
  refreshNetwork();
}

async function openFiles(id) {
  const feature = await api(`/api/features/${id}`);
  const files = await api(`/api/features/${id}/files`);
  openPanel(`Files — ${feature.name || feature.sourceId || ""}`, `
    ${files.map((file) => `<div class="list-card"><strong>${escapeHtml(file.name)}</strong><div class="muted">${escapeHtml(file.note || "")} · ${escapeHtml(file.created_by || "")}</div></div>`).join("") || `<p class="muted">No files related to this object.</p>`}
    ${can("network", "create") ? `<form id="file-form">
      ${row("Name", "name", "", true)}
      ${row("Note", "note", "", true)}
      <div class="panel-actions"><button class="primary" type="submit">Add file</button></div>
    </form>` : ""}`);
  if ($("file-form")) $("file-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    await api(`/api/features/${id}/files`, { method: "POST", body: JSON.stringify({ name: form.get("name"), note: form.get("note") }) });
    openFiles(id);
  };
}

function ispNodeKey(node) {
  return `${node.xType}:${node.xId}:${node.id}`;
}

function ispCollectKeys(node, keys) {
  if (node.children?.length) {
    keys.push(ispNodeKey(node));
    node.children.forEach((child) => ispCollectKeys(child, keys));
  }
  return keys;
}

function ispFlatten(node, depth, expanded) {
  const key = ispNodeKey(node);
  const hasChildren = Boolean(node.children?.length);
  const open = hasChildren && expanded.has(key);
  const rows = [{ ...node, key, depth, hasChildren, open }];
  if (open) {
    for (const child of node.children) rows.push(...ispFlatten(child, depth + 1, expanded));
  }
  return rows;
}

function ispFlatExport(node, rows = []) {
  rows.push(node);
  for (const child of node.children || []) ispFlatExport(child, rows);
  return rows;
}

function ispViewDefaultExpanded() {
  const saved = (state.settings && state.settings.osp) || {};
  return (saved["ISP View default display"] || "expanded") !== "collapsed";
}

async function openIspView(feature) {
  const data = await api(`/api/features/${feature.id}/isp-view`);
  const titleName = data.host?.xName || feature.name || `BDG-${feature.sourceId || ""}`;
  const title = `${titleName} - ISP VIEW`;
  openPanel(title, `
    <div class="isp-view">
      <div class="isp-bar">
        <button type="button" class="isp-export" title="Export">Export</button>
        <button type="button" class="isp-expand" title="Expand All">Expand All</button>
        <button type="button" class="isp-collapse" title="Collapse All">Collapse All</button>
      </div>
      <div class="isp-table-wrap">
        <table class="isp-tree">
          <thead><tr><th>Name</th><th>Id</th></tr></thead>
          <tbody></tbody>
        </table>
      </div>
    </div>`);
  const win = $("float-panel");
  win.classList.add("isp-win");
  win.classList.remove("attr-win", "tp-edit-win", "sk-win", "patch-win");
  win.style.width = `${Math.min(420, window.innerWidth - 48)}px`;
  $("panel-title").innerHTML = `${objectIcon(data.host?.xType || feature.xType)} ${escapeHtml(title)}`;
  wireIspView(win, feature, data);
}

function wireIspView(win, feature, data) {
  const root = data.tree;
  const rootKey = ispNodeKey(root);
  const allKeys = ispCollectKeys(root, []);
  const expanded = new Set(ispViewDefaultExpanded() ? allKeys : [rootKey]);
  if (!expanded.has(rootKey)) expanded.add(rootKey);
  const body = win.querySelector("tbody");
  const paint = () => {
    const rows = ispFlatten(root, 0, expanded);
    body.innerHTML = rows.map((row) => `
      <tr data-id="${row.id}" data-key="${escapeHtml(row.key)}" title="${escapeHtml(label(row.xType))}">
        <td>
          <span class="isp-name" style="padding-left:${row.depth * 16}px">
            <button type="button" class="isp-toggle${row.hasChildren ? "" : " empty"}" data-key="${escapeHtml(row.key)}" aria-label="${row.open ? "Collapse" : "Expand"}">${row.hasChildren ? (row.open ? "▾" : "▸") : ""}</button>
            ${objectIcon(row.xType)}<span>${escapeHtml(row.xName)}</span>
          </span>
        </td>
        <td>${escapeHtml(row.xId ?? "")}</td>
      </tr>`).join("");
    body.querySelectorAll("tr").forEach((tr) => {
      tr.onclick = () => {
        body.querySelectorAll("tr").forEach((item) => item.classList.toggle("selected", item === tr));
      };
      tr.ondblclick = () => showOnMap(Number(tr.dataset.id));
    });
    body.querySelectorAll(".isp-toggle:not(.empty)").forEach((button) => {
      button.onclick = (event) => {
        event.stopPropagation();
        const key = button.dataset.key;
        if (expanded.has(key)) expanded.delete(key);
        else expanded.add(key);
        paint();
      };
    });
    const empty = !(root.children || []).length;
    win.querySelector(".isp-export").disabled = false;
    win.querySelector(".isp-expand").disabled = empty;
    win.querySelector(".isp-collapse").disabled = empty;
  };
  paint();
  win.querySelector(".isp-expand").onclick = () => {
    allKeys.forEach((key) => expanded.add(key));
    expanded.add(rootKey);
    paint();
  };
  win.querySelector(".isp-collapse").onclick = () => {
    expanded.clear();
    expanded.add(rootKey);
    paint();
  };
  win.querySelector(".isp-export").onclick = () => {
    const rows = ispFlatExport(root);
    if (!rows.length) {
      toast("No records available to export.");
      return;
    }
    const lines = ["Name,Id,Type"].concat(rows.map((row) => `"${String(row.xName || "").replaceAll('"', '""')}",${row.xId ?? ""},"${label(row.xType)}"`));
    downloadText(`${root.xName || "ISP"}-IspView.csv`, lines.join("\n"), "text/csv");
  };
}

async function openTerminationEditor(id) {
  const data = await api(`/api/features/${id}/termination-editor`);
  openPanel(`${data.name || ""} - Termination Editor`, terminationEditorHtml(data));
  const win = $("float-panel");
  win.classList.add("tp-edit-win");
  win.classList.remove("attr-win", "wide", "sk-win");
  wireTerminationEditor(win, id, data);
}

function terminationEditorHtml(data) {
  const spans = (data.spans || []).map((spanId) => `<option value="${spanId}">${spanId}</option>`).join("");
  const choices = (items) => items.map((item) => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join("");
  return `
    <div class="tp-edit">
      <div class="tp-edit-bar">
        <button type="button" class="tp-update" title="Update">✓</button>
        <button type="button" class="tp-ports" title="Open Port List">Ports</button>
      </div>
      <form class="tp-editor">
        <div class="term-group">
          <h3>Strands attached to rear panel</h3>
          <div class="term-line"><label>End Span:</label><select name="sel_endSpan">${spans}</select></div>
          <div class="term-split">
            <label>From: <select name="sel_strndFrom"></select></label>
            <label>To: <select name="sel_strndTo"></select></label>
          </div>
        </div>
        <div class="term-group">
          <h3>Corresponding ports</h3>
          <div class="term-split">
            <label>From: <select name="sel_portFrom"></select></label>
            <label>To: <select name="sel_portTo"></select></label>
          </div>
        </div>
        <div class="term-group">
          <h3>Group identifiers for these positions</h3>
          <div class="term-stack">
            <label>Group:</label><input type="text" name="txt_group" value="${escapeHtml(data.name || "")}">
            <label>From:</label><input type="text" name="txt_groupFrom" value="">
            <label>To:</label><input type="text" name="txt_groupTo" value="">
          </div>
        </div>
        <div class="term-group">
          <h3>Default Values</h3>
          <div class="term-stack">
            <label>Connector:</label><select name="sel_connector">${choices(data.connectors || [])}</select>
            <label>Status:</label><select name="sel_status">${choices(data.statuses || [])}</select>
            <label>Priority:</label><select name="sel_priority">${choices(data.priorities || [])}</select>
            <label>User:</label><input type="text" name="txt_user" value="">
            <label>Comments:</label><input type="text" name="txt_comments" value="">
          </div>
        </div>
      </form>
    </div>`;
}

function wireTerminationEditor(win, id, initial) {
  let data = initial;
  const form = win.querySelector(".tp-editor");
  const endSpan = form.querySelector('[name="sel_endSpan"]');
  const strandFrom = form.querySelector('[name="sel_strndFrom"]');
  const strandTo = form.querySelector('[name="sel_strndTo"]');
  const portFrom = form.querySelector('[name="sel_portFrom"]');
  const portTo = form.querySelector('[name="sel_portTo"]');
  const groupFrom = form.querySelector('[name="txt_groupFrom"]');
  const groupTo = form.querySelector('[name="txt_groupTo"]');
  const optionList = (items) => items.map((item) => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join("");
  const fillStrands = () => {
    const spanId = Number(endSpan.value);
    const strands = (data.strands || []).filter((item) => item.spanId === spanId);
    strandFrom.innerHTML = `<option value="-1"></option>${strands.map((item) => `<option value="${item.strandId}">${item.num}</option>`).join("")}`;
    strandTo.innerHTML = `<option value="-1"></option>`;
  };
  const fillPorts = () => {
    portFrom.innerHTML = `<option value="-1"></option>${(data.ports || []).map((item) => `<option value="${item.id}">${item.num}</option>`).join("")}`;
    portTo.innerHTML = "";
  };
  const fillDefaults = () => {
    form.querySelector('[name="sel_connector"]').innerHTML = optionList(data.connectors || []);
    form.querySelector('[name="sel_status"]').innerHTML = optionList(data.statuses || []);
    form.querySelector('[name="sel_priority"]').innerHTML = optionList(data.priorities || []);
  };
  const applyPortTo = () => {
    if (portFrom.value === "" || portFrom.value === "-1" || strandFrom.value === "" || strandFrom.value === "-1" || strandTo.value === "" || strandTo.value === "-1") return;
    const selectedPort = (data.ports || []).find((item) => String(item.id) === portFrom.value);
    if (selectedPort) groupFrom.value = String(selectedPort.num);
    const target = Number(portFrom.value) + (Number(strandTo.value) - Number(strandFrom.value));
    const match = (data.ports || []).find((item) => item.id === target);
    portTo.innerHTML = match ? `<option value="${match.id}">${match.num}</option>` : "";
    if (match) groupTo.value = String(match.num);
  };
  endSpan.onchange = () => fillStrands();
  strandFrom.onchange = () => {
    if (strandFrom.value === "" || strandFrom.value === "-1") {
      win.dataset.dirty = "";
      return;
    }
    win.dataset.dirty = "1";
    const spanId = Number(endSpan.value);
    const selected = (data.strands || []).find((item) => item.spanId === spanId && String(item.strandId) === strandFrom.value);
    const next = (data.strands || []).filter((item) => item.spanId === spanId && selected && item.num >= selected.num);
    strandTo.innerHTML = next.map((item) => `<option value="${item.strandId}">${item.num}</option>`).join("");
    applyPortTo();
  };
  strandTo.onchange = () => applyPortTo();
  portFrom.onchange = () => applyPortTo();
  fillStrands();
  fillPorts();
  fillDefaults();
  win.querySelector(".tp-update").onclick = async () => {
    if (win.dataset.saving === "1") return;
    if (strandFrom.value === "" || strandTo.value === "") {
      toast("Missing strand selection");
      return;
    }
    if (portFrom.value === "" || portTo.value === "") {
      toast("Missing port selection");
      return;
    }
    if (Number(portTo.value) - Number(portFrom.value) !== Number(strandTo.value) - Number(strandFrom.value)) {
      toast("Range invalid");
      return;
    }
    win.dataset.saving = "1";
    try {
      data = await api(`/api/features/${id}/termination-editor`, {
        method: "POST",
        body: JSON.stringify({
          spanId: Number(endSpan.value),
          strandFromId: Number(strandFrom.value),
          strandToId: Number(strandTo.value),
          portFrom: Number(portFrom.value),
          portTo: Number(portTo.value),
          group: form.querySelector('[name="txt_group"]').value,
          groupFrom: groupFrom.value,
          groupTo: groupTo.value,
          connector: form.querySelector('[name="sel_connector"]').value,
          status: form.querySelector('[name="sel_status"]').value,
          priority: form.querySelector('[name="sel_priority"]').value,
          user: form.querySelector('[name="txt_user"]').value,
          comments: form.querySelector('[name="txt_comments"]').value
        })
      });
      const spanValue = endSpan.value;
      endSpan.innerHTML = (data.spans || []).map((spanId) => `<option value="${spanId}">${spanId}</option>`).join("");
      if ([...endSpan.options].some((option) => option.value === spanValue)) endSpan.value = spanValue;
      fillStrands();
      fillPorts();
      fillDefaults();
      win.dataset.dirty = "";
      toast("Save Successful");
    } catch (error) {
      toast(error.message || "The termination was not saved.");
    }
    win.dataset.saving = "";
  };
  win.querySelector(".tp-ports").onclick = () => openPortList(id);
  const close = win.querySelector(".win-close");
  close.onclick = async (event) => {
    event.stopPropagation();
    if (win.dataset.dirty === "1") {
      const closeAnyway = await askSave("There are unsaved changes. Close anyway?");
      if (!closeAnyway) return;
    }
    closeWindow(win);
  };
}

const PORT_LIST_COLUMNS = [
  ["num", "num"], ["grp", "grp"], ["fiberId", "fiberid"], ["status", "status"], ["users", "users"],
  ["priority", "priority"], ["label", "label"], ["comments", "comments"], ["termType", "termtype"],
  ["term", "Term"], ["patch", "Patch"], ["route", "Route"]
];
const PORT_BATCH_FIELDS = ["comments", "fiberId", "frequency", "grp", "label", "level", "portType", "priority", "side", "status", "termType", "units", "users"];

async function openPortList(id) {
  const data = await api(`/api/features/${id}/port-list`);
  openPanel(`${data.name || ""} - Port List`, portListHtml(data));
  const win = $("float-panel");
  win.classList.add("port-list-win");
  win.style.width = `${Math.min(750, window.innerWidth - 48)}px`;
  win.classList.remove("attr-win", "tp-edit-win", "sk-win");
  wirePortList(win, id, data);
}

function portListHtml(data) {
  const head = PORT_LIST_COLUMNS.map(([, label]) => `<th>${label}</th>`).join("");
  const body = (data.ports || []).map((port) => `<tr data-port="${port.num}">${PORT_LIST_COLUMNS.map(([key]) => `<td>${key === "num" ? `<span class="port-dot ${port.status === "Used" ? "used" : port.status === "Available" ? "free" : ""}"></span>` : ""}${escapeHtml(port[key] ?? "")}</td>`).join("")}</tr>`).join("");
  return `
    <div class="port-list">
      <div class="port-list-bar">
        <button type="button" class="port-refresh" title="Refresh">↻</button>
        <button type="button" class="port-delete" title="Delete Terminations" aria-label="Delete Terminations"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M6.2 1.5h3.6l.4 1h3.3v1.4H2.5V2.5h3.3l.4-1zM3.4 5h9.2l-.7 8.2a1 1 0 0 1-1 .8H5.1a1 1 0 0 1-1-.8L3.4 5zm2.1 1.3.3 5.8h1.1l-.3-5.8H5.5zm2.4 0v5.8h1.1V6.3H7.9zm2.3 0-.3 5.8h1.1l.3-5.8H10.2z"/></svg></button>
        <button type="button" class="port-route" title="For the selected row, open a window to show the route detail and highlight the route on the map.">Route Detail</button>
        <button type="button" class="port-wave" title="For the selected row, open a window to show the route WaveView.">WaveView</button>
        <button type="button" class="port-schematic" title="Show Route Schematic">Route Schematic</button>
        <button type="button" class="port-batch">Batch Update</button>
        <button type="button" class="port-propagate">Port Propagation</button>
        <button type="button" class="port-csv" title="Save as CSV">CSV</button>
      </div>
      <div class="port-table-wrap"><table class="port-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>
      <form class="port-dialog" hidden>
        <h3></h3>
        <div class="port-dialog-body"></div>
        <div class="port-dialog-actions"><button type="button" class="port-dialog-cancel">Cancel</button><button type="submit" class="port-dialog-go">Update</button></div>
      </form>
    </div>`;
}

function wirePortList(win, id, initial) {
  let data = initial;
  const selected = () => [...win.querySelectorAll(".port-table tr.selected")].map((row) => Number(row.dataset.port));
  const paint = (next) => {
    data = next;
    const body = win.querySelector(".port-table tbody");
    body.innerHTML = (data.ports || []).map((port) => `<tr data-port="${port.num}">${PORT_LIST_COLUMNS.map(([key]) => `<td>${key === "num" ? `<span class="port-dot ${port.status === "Used" ? "used" : port.status === "Available" ? "free" : ""}"></span>` : ""}${escapeHtml(port[key] ?? "")}</td>`).join("")}</tr>`).join("");
    body.querySelectorAll("tr").forEach((row) => {
      row.onclick = (event) => {
        if (!event.ctrlKey && !event.metaKey) body.querySelectorAll("tr.selected").forEach((item) => item.classList.remove("selected"));
        row.classList.toggle("selected", event.ctrlKey || event.metaKey ? !row.classList.contains("selected") : true);
      };
    });
  };
  paint(data);
  const dialog = win.querySelector(".port-dialog");
  const closeDialog = () => { dialog.hidden = true; };
  win.querySelector(".port-dialog-cancel").onclick = closeDialog;
  const requireSelection = () => {
    const nums = selected();
    if (!nums.length) toast("Select a port first");
    return nums;
  };
  win.querySelector(".port-refresh").onclick = async () => paint(await api(`/api/features/${id}/port-list`));
  win.querySelector(".port-csv").onclick = () => {
    const lines = [PORT_LIST_COLUMNS.map(([, label]) => label).join(",")];
    for (const port of data.ports || []) lines.push(PORT_LIST_COLUMNS.map(([key]) => `"${String(port[key] ?? "").replace(/"/g, '""')}"`).join(","));
    downloadText(`${data.name || "ports"}-port-list.csv`, lines.join("\n"), "text/csv");
  };
  win.querySelector(".port-delete").onclick = async () => {
    const nums = requireSelection();
    if (!nums.length) return;
    paint(await api(`/api/features/${id}/port-list`, { method: "POST", body: JSON.stringify({ action: "clear", nums }) }));
  };
  win.querySelector(".port-batch").onclick = () => {
    const nums = requireSelection();
    if (!nums.length) return;
    dialog.hidden = false;
    dialog.querySelector("h3").textContent = `Batch update ${nums.length} ${nums.length === 1 ? "entity" : "entities"} of type Port`;
    const fieldLabel = (key) => key === "fiberId" ? "fiberid" : key === "termType" ? "termtype" : key === "portType" ? "porttype" : key === "level" ? "level_" : key;
    const chosen = [];
    dialog.querySelector(".port-dialog-body").innerHTML = `<label>Field <select name="field"><option value="">Select a field to update...</option>${PORT_BATCH_FIELDS.map((field) => `<option value="${field}">${fieldLabel(field)}</option>`).join("")}</select></label><div class="port-batch-rows"></div>`;
    const field = dialog.querySelector("[name=field]");
    const rows = dialog.querySelector(".port-batch-rows");
    const drawRows = () => {
      rows.innerHTML = chosen.map((key) => {
        const choices = key === "status" ? TERM_STATUSES_PORT : key === "priority" ? TERM_PRIORITIES_PORT : key === "termType" ? TERM_CONNECTORS_PORT : null;
        const control = choices
          ? `<select name="value" data-key="${key}">${choices.map((item) => `<option>${escapeHtml(item)}</option>`).join("")}</select>`
          : key === "comments"
            ? `<textarea name="value" data-key="${key}" rows="3"></textarea>`
            : `<input name="value" data-key="${key}" type="text">`;
        return `<div class="port-batch-row"><span>${fieldLabel(key)}</span>${control}<button type="button" class="port-batch-remove" data-key="${key}" title="Remove">×</button></div>`;
      }).join("");
      rows.querySelectorAll(".port-batch-remove").forEach((button) => {
        button.onclick = () => {
          const index = chosen.indexOf(button.dataset.key);
          if (index >= 0) chosen.splice(index, 1);
          drawRows();
        };
      });
    };
    field.onchange = () => {
      const key = field.value;
      field.value = "";
      if (!key || chosen.includes(key) || chosen.length >= 2) return;
      chosen.push(key);
      drawRows();
    };
    dialog.onsubmit = async (event) => {
      event.preventDefault();
      if (!chosen.length) return;
      const fields = {};
      dialog.querySelectorAll("input[data-key], textarea[data-key], select[data-key]").forEach((input) => { fields[input.dataset.key] = input.value; });
      closeDialog();
      paint(await api(`/api/features/${id}/port-list`, { method: "POST", body: JSON.stringify({ action: "update", nums, fields }) }));
    };
  };
  win.querySelector(".port-propagate").onclick = () => {
    const nums = requireSelection();
    if (!nums.length) return;
    dialog.hidden = false;
    dialog.querySelector("h3").textContent = "Port Propagation";
    dialog.querySelector(".port-dialog-body").innerHTML = `<p>Select which properties you would like to propagate to all other ports on the route of this port.</p><label><input type="checkbox" value="status" checked> status</label><label><input type="checkbox" value="users"> users</label><label><input type="checkbox" value="priority"> priority</label>`;
    dialog.querySelector(".port-dialog-go").textContent = "Apply";
    dialog.onsubmit = async (event) => {
      event.preventDefault();
      const keys = [...dialog.querySelectorAll("input:checked")].map((input) => input.value);
      closeDialog();
      dialog.querySelector(".port-dialog-go").textContent = "Update";
      paint(await api(`/api/features/${id}/port-list`, { method: "POST", body: JSON.stringify({ action: "propagate", nums: [nums[0]], keys }) }));
    };
  };
  const openRoute = async (mode) => {
    const nums = requireSelection();
    if (!nums.length) return;
    const route = await api(`/api/features/${id}/port-list/${nums[0]}/route`);
    if (mode === "schematic") {
      openPanel(`${data.name || ""} - ${nums[0]} - Route Schematic`, `
        <div class="port-schematic">
          <div class="port-list-bar"><button type="button" class="port-splice">Splice Points</button><button type="button" class="port-png">Save as PNG</button></div>
          <div class="port-card" id="port-card"><strong>${escapeHtml(data.name || "")}${route.buildingId ? ` (${route.buildingId})` : ""}</strong><br>${escapeHtml((data.ports.find((item) => item.num === nums[0]) || {}).label || String(nums[0]))}<br>${escapeHtml(route.address || "")}<br>${route.lng != null ? `x: ${route.lng}<br>y: ${route.lat}` : ""}</div>
        </div>`);
      const panel = $("float-panel");
      panel.classList.add("port-list-win");
      const spliceId = (route.legs || []).map((leg) => leg.spliceId).find(Boolean);
      panel.querySelector(".port-splice").onclick = () => { if (spliceId) openSpliceView(spliceId, "diagram"); };
      panel.querySelector(".port-png").onclick = () => {
        const card = panel.querySelector("#port-card");
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 240;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#222";
        ctx.font = "16px sans-serif";
        String(card.innerText || "").split("\n").forEach((line, index) => ctx.fillText(line, 24, 40 + index * 28));
        const link = document.createElement("a");
        link.href = canvas.toDataURL("image/png");
        link.download = `${data.name || "port"}-${nums[0]}-route.png`;
        link.click();
      };
      return;
    }
    const columns = mode === "wave"
      ? [["leg", "Leg"], ["object", "Object"], ["parent", "Parent"], ["location", "Location"]]
      : [["leg", "Leg"], ["object", "Object"], ["parent", "Parent"], ["location", "Location"], ["address", "Address"], ["status", "Status"], ["leased", "Leased"], ["scale", "Scale Factor"], ["mapDistance", "Map Distance / Total (m)"], ["opticalDistance", "Optical Distance / Total (m)"], ["loss", "Individual Loss"], ["cumulative", "Cumulative Loss"]];
    const title = mode === "wave" ? "WaveView" : "Route Detail";
    openPanel(`${data.name || ""} - ${nums[0]} - ${title}`, `
      <div class="port-list">
        <div class="port-list-bar">
          <button type="button" class="port-route-refresh" title="Refresh">↻</button>
          ${mode === "detail" ? `<button type="button" class="port-map" title="Map route">Map Route</button>
          <button type="button" class="port-schematic-link" title="Show Route Schematic">Route Schematic</button>
          <button type="button" class="port-fault" title="Find the location at the distance entered in the text box">Find Fault</button>
          <input class="port-distance" placeholder="Distance" aria-label="Distance">
          <input class="port-increment" placeholder="Increment" aria-label="Increment">
          <button type="button" class="port-increment-go" title="Increment fault distance by amount in text box">Increment</button>
          <button type="button" class="port-route-csv" title="Save as CSV">CSV</button>
          <button type="button" class="port-kmz" title="Save as KMZ">KMZ</button>
          <button type="button" class="port-save-route" title="${route.savedRoute ? "Open Saved Route" : "Create a Saved Route based on this route."}">${route.savedRoute ? "Open Saved Route" : "Create Saved Route"}</button>` : `<button type="button" class="port-route-csv" title="Save as CSV">CSV</button>`}
        </div>
        <div class="port-table-wrap"><table class="port-table route-table"><thead><tr>${columns.map(([, label]) => `<th>${label}</th>`).join("")}</tr></thead>
        <tbody>${(route.legs || []).map((leg, index) => `<tr data-leg="${index}">${columns.map(([key]) => `<td>${escapeHtml(leg[key] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      </div>`);
    const panel = $("float-panel");
    panel.classList.add("port-list-win", "route-win");
    panel.style.width = `${Math.min(900, window.innerWidth - 48)}px`;
    const csv = () => {
      const lines = [columns.map(([, label]) => label).join(",")];
      for (const leg of route.legs || []) lines.push(columns.map(([key]) => `"${String(leg[key] ?? "").replace(/"/g, '""')}"`).join(","));
      downloadText(`${data.name || "route"}-${nums[0]}-${title}.csv`, lines.join("\n"), "text/csv");
    };
    panel.querySelector(".port-route-csv").onclick = csv;
    panel.querySelector(".port-route-refresh").onclick = () => openRoute(mode);
    const routePath = () => (route.legs || []).flatMap((leg) => (leg.path || []).map((coord) => ({ lng: coord[0], lat: coord[1] })));
    const showRouteOnMap = () => {
      if (!state.map) return;
      if (state.portRouteLine) state.portRouteLine.setMap(null);
      const path = routePath();
      if (path.length > 1) {
        state.portRouteLine = new google.maps.Polyline({ path, map: state.map, strokeColor: "#c62828", strokeWeight: 5, zIndex: 40 });
        const bounds = new google.maps.LatLngBounds();
        path.forEach((point) => bounds.extend(point));
        state.map.fitBounds(bounds);
      } else if (route.lat != null && route.lng != null) {
        state.map.panTo({ lat: route.lat, lng: route.lng });
      }
    };
    const findFault = () => {
      const distance = Number(panel.querySelector(".port-distance")?.value);
      panel.querySelectorAll(".route-table tbody tr").forEach((row) => row.classList.remove("fault-leg"));
      if (!Number.isFinite(distance) || distance < 0) return;
      let walked = 0;
      let hit = null;
      (route.legs || []).forEach((leg, index) => {
        if (hit || !Number.isFinite(leg.length)) return;
        const next = walked + leg.length;
        if (distance <= next) hit = { leg, index, fraction: leg.length ? (distance - walked) / leg.length : 0 };
        walked = next;
      });
      if (!hit) {
        let index = -1;
        (route.legs || []).forEach((leg, legIndex) => { if (Number.isFinite(leg.length)) index = legIndex; });
        if (index < 0) return;
        hit = { leg: route.legs[index], index, fraction: 1 };
      }
      panel.querySelector(`.route-table tbody tr[data-leg="${hit.index}"]`)?.classList.add("fault-leg");
      const path = hit.leg.path || [];
      if (!state.map || path.length < 2) return;
      const point = pointAlong(path, Math.min(1, Math.max(0, hit.fraction)));
      if (state.portFaultMarker) state.portFaultMarker.setMap(null);
      state.portFaultMarker = new google.maps.Marker({ position: point, map: state.map, title: `Fault ${distance} m` });
      state.map.panTo(point);
    };
    const mapButton = panel.querySelector(".port-map");
    if (mapButton) mapButton.onclick = showRouteOnMap;
    const schematicButton = panel.querySelector(".port-schematic-link");
    if (schematicButton) schematicButton.onclick = () => openRoute("schematic");
    const faultButton = panel.querySelector(".port-fault");
    if (faultButton) faultButton.onclick = findFault;
    const incrementButton = panel.querySelector(".port-increment-go");
    if (incrementButton) incrementButton.onclick = () => {
      const distance = panel.querySelector(".port-distance");
      const increment = Number(panel.querySelector(".port-increment").value);
      if (!distance || !Number.isFinite(increment)) return;
      distance.value = String((Number(distance.value) || 0) + increment);
      findFault();
    };
    const kmzButton = panel.querySelector(".port-kmz");
    if (kmzButton) kmzButton.onclick = () => {
      const path = routePath();
      downloadKmz(`${data.name || "route"}-${nums[0]}.kmz`, path.length ? path : (route.lat != null ? [{ lng: route.lng, lat: route.lat }] : []), `${data.name || "Route"} ${nums[0]}`);
    };
    const saveButton = panel.querySelector(".port-save-route");
    if (saveButton) saveButton.onclick = async () => {
      if (route.savedRoute) {
        openPanel(`${route.savedRoute} - Saved Route`, `
          <div class="port-list">
            <div class="port-list-bar">
              <button type="button" class="port-map" title="Map route">Map Route</button>
              <button type="button" class="port-schematic-link" title="Show Route Schematic">Schematic</button>
              <button type="button" class="port-fault" title="Find the location at the distance entered in the text box">Find Fault</button>
              <input class="port-distance" placeholder="Distance" aria-label="Distance">
              <button type="button" class="port-increment-go" title="Increment fault distance by amount in text box">Increment</button>
              <input class="port-increment" placeholder="Increment" aria-label="Increment">
              <button type="button" class="port-route-csv" title="Save as CSV">CSV</button>
              <button type="button" class="port-kmz" title="Save as KMZ">KMZ</button>
            </div>
            <div class="port-table-wrap"><table class="port-table route-table"><thead><tr>${columns.map(([, label]) => `<th>${label}</th>`).join("")}</tr></thead>
            <tbody>${(route.legs || []).map((leg) => `<tr>${columns.map(([key]) => `<td>${escapeHtml(leg[key] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
          </div>`);
        const savedPanel = $("float-panel");
        savedPanel.classList.add("port-list-win", "route-win");
        savedPanel.style.width = `${Math.min(900, window.innerWidth - 48)}px`;
        savedPanel.querySelector(".port-map").onclick = showRouteOnMap;
        savedPanel.querySelector(".port-schematic-link").onclick = () => openRoute("schematic");
        savedPanel.querySelector(".port-fault").onclick = () => panel.querySelector(".port-fault").click();
        savedPanel.querySelector(".port-route-csv").onclick = csv;
        savedPanel.querySelector(".port-kmz").onclick = () => kmzButton.click();
        return;
      }
      const saved = await api(`/api/features/${id}/port-list`, { method: "POST", body: JSON.stringify({ action: "save-route", nums, name: `port : ${nums[0]}` }) });
      openPanel(`${saved.saved.name} - Saved Route`, `<div class="port-list"><p>Saved route <strong>${escapeHtml(saved.saved.name)}</strong> for port ${saved.saved.port}.</p></div>`);
      $("float-panel").classList.add("port-list-win");
    };
  };
  win.querySelector(".port-route").onclick = () => openRoute("detail");
  win.querySelector(".port-wave").onclick = () => openRoute("wave");
  win.querySelector(".port-schematic").onclick = () => openRoute("schematic");
}

const TERM_CONNECTORS_PORT = ["unk", "SC/APC", "LC/APC"];
const TERM_STATUSES_PORT = ["Used", "Available", "Dead"];
const TERM_PRIORITIES_PORT = ["high", "medium", "low", "unk"];

function patchHostTitle(data) {
  return data.host?.name || (data.host?.xType === "bdg" ? `BDG-${data.host.sourceId}` : String(data.host?.sourceId || ""));
}

function patchSelectOptions(items, valueKey, labelKey, selected, placeholder) {
  const rows = [{ value: "", label: placeholder }, ...items.map((item) => ({
    value: String(item[valueKey] ?? ""),
    label: item[labelKey] || item.name || item.xName || ""
  }))];
  return rows.map((item) => `<option value="${escapeHtml(item.value)}" ${String(item.value) === String(selected ?? "") ? "selected" : ""}>${escapeHtml(item.label)}</option>`).join("");
}

function patchPortLabel(port) {
  const patchLabel = `${port.fiberid || port.side || ""}:${port.grp || port.label || ""}`;
  return `${port.num}:${patchLabel}`.replace(/:$/, "");
}

function patchDeviceValue(device) {
  return device ? `${device.xType}_${device.xId}` : "";
}

async function openPatchEditor(feature) {
  const data = await api(`/api/features/${feature.id}/patches`);
  const title = `${patchHostTitle(data)} - Patch Editor`;
  openPanel(title, patchEditorHtml(data), true);
  const win = $("float-panel");
  win.classList.add("patch-win", "patch-edit-win");
  win.classList.remove("attr-win", "tp-edit-win", "sk-win");
  win.style.width = `${Math.min(800, window.innerWidth - 48)}px`;
  $("panel-title").innerHTML = `${objectIcon(data.host.xType)} ${escapeHtml(title)}`;
  wirePatchEditor(win, feature, data);
}

function patchEditorHtml(data) {
  return `
    <div class="patch-editor">
      <div class="patch-bar">
        <button type="button" class="patch-existing" title="Show Existing Patches">Patches</button>
      </div>
      <div class="patch-create">
        <div class="patch-col">
          <h3>From</h3>
          <div class="patch-field"><label>Room</label><select name="roomFrom"></select></div>
          <div class="patch-field"><label>Rack</label><select name="rackFrom"></select></div>
          <div class="patch-field"><label>Device</label><select name="deviceFrom"></select></div>
          <div class="patch-field"><label>Port</label><select name="portFrom"></select></div>
        </div>
        <div class="patch-col">
          <h3>To</h3>
          <div class="patch-field"><label>Room</label><select name="roomTo"></select></div>
          <div class="patch-field"><label>Rack</label><select name="rackTo"></select></div>
          <div class="patch-field"><label>Device</label><select name="deviceTo"></select></div>
          <div class="patch-field"><label>Port</label><select name="portTo"></select></div>
        </div>
      </div>
      <div class="patch-actions">
        <button type="button" name="createPatchBtn" disabled title="No ports selected">Create Patch</button>
        <button type="button" name="deletePatchBtn" disabled title="No port selected">Delete Patch</button>
      </div>
    </div>`;
}

function wirePatchEditor(win, feature, initial) {
  let data = initial;
  const root = win.querySelector(".patch-editor");
  const fillSelect = (name, html) => {
    const select = root.querySelector(`select[name="${name}"]`);
    const previous = select.value;
    select.innerHTML = html;
    if ([...select.options].some((option) => option.value === previous)) select.value = previous;
  };
  const selectedRoom = (side) => {
    const value = root.querySelector(`select[name="room${side}"]`).value;
    return data.rooms.find((item) => String(item.roomid) === value) || { roomid: -1, name: "<all>" };
  };
  const selectedRack = (side) => {
    const value = root.querySelector(`select[name="rack${side}"]`).value;
    return data.racks.find((item) => String(item.rackid) === value) || { rackid: -1, name: "<all>" };
  };
  const selectedDevice = (side) => {
    const value = root.querySelector(`select[name="device${side}"]`).value;
    if (!value) return null;
    const [xType, xId] = value.split("_");
    return data.devices.find((item) => item.xType === xType && String(item.xId) === String(xId)) || null;
  };
  const selectedPort = (side) => {
    const device = selectedDevice(side);
    const value = root.querySelector(`select[name="port${side}"]`).value;
    if (!device || !value) return null;
    const ports = data.portsByDevice[`${device.xType}_${device.xId}`] || [];
    return ports.find((item) => String(item.portid) === value) || null;
  };
  const patchedPort = (device, port) => {
    if (!device || !port) return null;
    return data.patches.find((item) =>
      (String(item.fromPort?.xType) === device.xType && Number(item.fromPort?.xId) === Number(device.xId) && Number(item.fromPort?.portid) === Number(port.portid))
      || (String(item.toPort?.xType) === device.xType && Number(item.toPort?.xId) === Number(device.xId) && Number(item.toPort?.portid) === Number(port.portid))
    ) || null;
  };
  const refresh = () => {
    ["From", "To"].forEach((side) => {
      const room = selectedRoom(side);
      const rack = selectedRack(side);
      fillSelect(`room${side}`, patchSelectOptions(data.rooms, "roomid", "name", room.roomid > 0 ? room.roomid : "", "<all>"));
      const racks = data.racks.filter((item) => room.roomid < 0 || item.roomid == null || Number(item.roomid) === Number(room.roomid));
      fillSelect(`rack${side}`, patchSelectOptions(racks, "rackid", "name", rack.rackid > 0 ? rack.rackid : "", "<all>"));
      const devices = data.devices.filter((item) => {
        const roomOk = room.roomid < 0 || item.roomid == null || Number(item.roomid) === Number(room.roomid);
        const rackOk = rack.rackid < 0 || item.rackid == null || Number(item.rackid) === Number(rack.rackid);
        return roomOk && rackOk;
      });
      const device = selectedDevice(side);
      fillSelect(`device${side}`, `<option value="">&lt;choose one&gt;</option>${devices.map((item) => `<option value="${escapeHtml(patchDeviceValue(item))}" ${device && item.xType === device.xType && Number(item.xId) === Number(device.xId) ? "selected" : ""}>${escapeHtml(item.xName)}</option>`).join("")}`);
      const current = selectedDevice(side);
      const ports = current ? (data.portsByDevice[`${current.xType}_${current.xId}`] || []) : [];
      const port = selectedPort(side);
      fillSelect(`port${side}`, `<option value=""></option>${ports.map((item) => {
        const used = patchedPort(current, item);
        const extra = used ? ` (${used.fromDevice === current.xName ? used.toDevice : used.fromDevice}(${used.fromDevice === current.xName ? used.toPortNum : used.fromPortNum}))` : "";
        return `<option value="${escapeHtml(String(item.portid))}" ${port && Number(port.portid) === Number(item.portid) ? "selected" : ""}>${escapeHtml(`${patchPortLabel(item)}${extra}`)}</option>`;
      }).join("")}`);
    });
    const fromPort = selectedPort("From");
    const toPort = selectedPort("To");
    const fromDevice = selectedDevice("From");
    const toDevice = selectedDevice("To");
    const createBtn = root.querySelector('button[name="createPatchBtn"]');
    const deleteBtn = root.querySelector('button[name="deletePatchBtn"]');
    if (!fromPort || !toPort) {
      createBtn.disabled = true;
      createBtn.title = "No ports selected";
    } else if (fromDevice && toDevice && fromDevice.xType === toDevice.xType && Number(fromDevice.xId) === Number(toDevice.xId) && Number(fromPort.portid) === Number(toPort.portid)) {
      createBtn.disabled = true;
      createBtn.title = "Duplicate ports selected";
    } else if (patchedPort(fromDevice, fromPort) || patchedPort(toDevice, toPort)) {
      createBtn.disabled = true;
      createBtn.title = "Selected ports are in use";
    } else {
      createBtn.disabled = false;
      createBtn.title = "";
    }
    const deletePort = toPort || fromPort;
    const deleteDevice = toPort ? toDevice : fromDevice;
    if (!deletePort) {
      deleteBtn.disabled = true;
      deleteBtn.title = "No port selected";
    } else if (!patchedPort(deleteDevice, deletePort)) {
      deleteBtn.disabled = true;
      deleteBtn.title = "Port does not have a patch";
    } else {
      deleteBtn.disabled = false;
      deleteBtn.title = "";
    }
  };
  root.querySelectorAll("select").forEach((select) => {
    select.onchange = refresh;
  });
  refresh();
  root.querySelector(".patch-existing").onclick = () => openExistingPatches(feature);
  root.querySelector('button[name="createPatchBtn"]').onclick = async () => {
    const fromDevice = selectedDevice("From");
    const toDevice = selectedDevice("To");
    const fromPort = selectedPort("From");
    const toPort = selectedPort("To");
    if (!fromDevice || !toDevice || !fromPort || !toPort) return;
    try {
      data = await api(`/api/features/${feature.id}/patches`, {
        method: "POST",
        body: JSON.stringify({
          action: "create",
          patchType: (data.patchTypes[0] || {}).text || "",
          units: "unk",
          from: { ...fromPort, xType: fromDevice.xType, xId: fromDevice.xId, featureId: fromDevice.id },
          to: { ...toPort, xType: toDevice.xType, xId: toDevice.xId, featureId: toDevice.id }
        })
      });
      toast("Save Successful");
      refresh();
    } catch (error) {
      toast(error.message || "There was a problem creating the patch");
    }
  };
  root.querySelector('button[name="deletePatchBtn"]').onclick = async () => {
    const fromPort = selectedPort("From");
    const toPort = selectedPort("To");
    const fromDevice = selectedDevice("From");
    const toDevice = selectedDevice("To");
    const patch = patchedPort(toDevice, toPort) || patchedPort(fromDevice, fromPort);
    if (!patch) return;
    if (!window.confirm("Delete this patch?")) return;
    try {
      data = await api(`/api/features/${feature.id}/patches`, {
        method: "POST",
        body: JSON.stringify({ action: "delete", patchid: patch.patchid })
      });
      toast("Delete successful");
      refresh();
    } catch (error) {
      toast(error.message || "There was a problem deleting the patch");
    }
  };
}

const EXISTING_PATCH_COLUMNS = [
  ["fromDevice", "Device"],
  ["fromPortNum", "Port"],
  ["fromGroup", "Group"],
  ["fromFiber", "Fiber"],
  ["fromLabel", "Label"],
  ["patchType", "Patch Type"],
  ["length", "Length"],
  ["units", "Units"],
  ["toDevice", "Device"],
  ["toPortNum", "Port"],
  ["toGroup", "Group"],
  ["toFiber", "Fiber"],
  ["toLabel", "Label"]
];

async function openExistingPatches(feature) {
  const data = await api(`/api/features/${feature.id}/patches`);
  const title = `${patchHostTitle(data)} - EXISTING PATCHES`;
  openPanel(title, existingPatchesHtml(data), true);
  const win = $("float-panel");
  win.classList.add("patch-win");
  win.classList.remove("attr-win", "tp-edit-win", "sk-win", "patch-edit-win");
  win.style.width = `${Math.min(980, window.innerWidth - 48)}px`;
  $("panel-title").innerHTML = `${objectIcon(data.host.xType)} ${escapeHtml(title)}`;
  wireExistingPatches(win, feature, data);
}

function existingPatchesHtml(data) {
  return `
    <div class="patch-existing-win">
      <div class="patch-bar">
        <button type="button" class="patch-refresh" title="Refresh">↻</button>
        <button type="button" class="patch-map" title="Map">Map</button>
        <button type="button" class="patch-edit" title="Edit Patches">Edit Patches</button>
        <button type="button" class="patch-csv" title="Save as CSV">CSV</button>
      </div>
      <div class="patch-devices">
        <label>Devices:</label>
        <select name="device"></select>
      </div>
      <div class="patch-table-wrap">
        <table class="patch-table">
          <thead><tr>${EXISTING_PATCH_COLUMNS.map(([, label]) => `<th>${label}</th>`).join("")}</tr></thead>
          <tbody></tbody>
        </table>
      </div>
    </div>`;
}

function wireExistingPatches(win, feature, initial) {
  let data = initial;
  const root = win.querySelector(".patch-existing-win");
  const deviceSelect = root.querySelector('select[name="device"]');
  const paint = (next) => {
    data = next;
    const selected = deviceSelect.value;
    deviceSelect.innerHTML = `<option value="">&lt;all devices&gt;</option>${data.devices.map((item) => {
      const value = patchDeviceValue(item);
      return `<option value="${escapeHtml(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(item.xName)}</option>`;
    }).join("")}`;
    const [xType, xId] = String(deviceSelect.value || "").split("_");
    const device = data.devices.find((item) => item.xType === xType && String(item.xId) === String(xId));
    const rows = device
      ? data.patches.filter((item) =>
        (Number(item.fromDeviceId) === Number(device.xId) && item.fromPort?.xType === device.xType)
        || (Number(item.toDeviceId) === Number(device.xId) && item.toPort?.xType === device.xType)
      )
      : data.patches;
    const body = root.querySelector("tbody");
    body.innerHTML = rows.map((item) => `<tr data-patchid="${item.patchid}">${EXISTING_PATCH_COLUMNS.map(([key]) => {
      if (key === "patchType") {
        return `<td><select data-field="patchType">${(data.patchTypes || []).map((type) => `<option value="${escapeHtml(type.text)}" ${type.text === item.patchType ? "selected" : ""}>${escapeHtml(type.text)}</option>`).join("")}</select></td>`;
      }
      if (key === "length") return `<td><input data-field="length" value="${escapeHtml(item.length ?? "")}"></td>`;
      if (key === "units") {
        return `<td><select data-field="units">${(data.units || []).map((unit) => `<option value="${escapeHtml(unit)}" ${unit === item.units ? "selected" : ""}>${escapeHtml(unit)}</option>`).join("")}</select></td>`;
      }
      return `<td>${escapeHtml(item[key] ?? "")}</td>`;
    }).join("")}</tr>`).join("");
    body.querySelectorAll("tr").forEach((row) => {
      row.onclick = () => {
        body.querySelectorAll("tr").forEach((item) => item.classList.toggle("selected", item === row));
      };
      row.querySelectorAll("[data-field]").forEach((field) => {
        field.onchange = async (event) => {
          event.stopPropagation();
          try {
            data = await api(`/api/features/${feature.id}/patches`, {
              method: "POST",
              body: JSON.stringify({
                action: "update",
                patchid: Number(row.dataset.patchid),
                [field.dataset.field]: field.value
              })
            });
            toast("Patch updated");
            paint(data);
          } catch (error) {
            toast(error.message || "There was a problem updating the patch");
          }
        };
      });
    });
  };
  paint(data);
  deviceSelect.onchange = () => paint(data);
  root.querySelector(".patch-refresh").onclick = async () => {
    paint(await api(`/api/features/${feature.id}/patches`));
  };
  root.querySelector(".patch-map").onclick = () => showOnMap(feature.id);
  root.querySelector(".patch-edit").onclick = () => openPatchEditor(feature);
  root.querySelector(".patch-csv").onclick = () => {
    const [xType, xId] = String(deviceSelect.value || "").split("_");
    const device = data.devices.find((item) => item.xType === xType && String(item.xId) === String(xId));
    const rows = device
      ? data.patches.filter((item) =>
        (Number(item.fromDeviceId) === Number(device.xId) && item.fromPort?.xType === device.xType)
        || (Number(item.toDeviceId) === Number(device.xId) && item.toPort?.xType === device.xType)
      )
      : data.patches;
    if (!rows.length) {
      toast("No data to export");
      return;
    }
    const lines = [EXISTING_PATCH_COLUMNS.map(([, label]) => label).join(",")].concat(
      rows.map((item) => EXISTING_PATCH_COLUMNS.map(([key]) => `"${String(item[key] ?? "").replaceAll('"', '""')}"`).join(","))
    );
    downloadText(`${patchHostTitle(data)}-Patches.csv`, lines.join("\n"), "text/csv");
  };
}

async function addWorkOrder(feature) {
  if (!can("network", "create")) return;
  const created = await api("/api/work-orders", {
    method: "POST",
    body: JSON.stringify({ featureId: feature.id, title: `${feature.typeLabel || label(feature.xType)} ${feature.name || feature.sourceId || ""}` })
  });
  openPanel("Work order", `<p>Added to work order <strong>#${created.id}</strong>.</p><p class="muted">${escapeHtml(created.title)}</p>`);
}

async function editFeatureStyle(id) {
  if (!(can("network", "edit") && can("network", "save"))) return;
  const feature = await api(`/api/features/${id}`);
  openPanel(`Edit Style — ${feature.name || ""}`, `
    <form id="style-form">
      ${row("Stroke", "stroke", feature.style?.stroke || "#000000", true, "color")}
      ${row("Fill", "fill", feature.style?.fill || "#E0E0E0", true, "color")}
      <div class="panel-actions"><button class="primary" type="submit">Save style</button></div>
    </form>`);
  $("style-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    await api(`/api/features/${id}`, {
      method: "PUT",
      body: JSON.stringify({ style: { ...(feature.style || {}), stroke: form.get("stroke"), fill: form.get("fill") }, geometry: feature.geometry, properties: feature.properties, name: feature.name })
    });
    closePanel();
    loadFeatures();
  };
}

async function openSpliceView(id, mode) {
  const data = await api(`/api/features/${id}/splice-key`);
  state.spliceKey = data;
  const splice = data.splice;
  const cables = data.cables || [];
  const pairs = data.pairs || [];
  const title = mode === "diagram"
    ? `${String(splice.name || "Splice").toUpperCase()} - SPLICE KEY DIAGRAM`
    : mode === "editor"
      ? `${String(splice.name || "Splice").toUpperCase()} - SPLICE KEY EDITOR`
      : mode === "list"
        ? `${String(splice.name || "Splice").toUpperCase()} - SPLICE LIST`
        : `${{ sheet: "Splice Spreadsheet" }[mode] || "Splice Key"} — ${splice.name || ""}`;
  openPanel(title, spliceViewHtml(mode, data), true);
  $("float-panel").classList.toggle("sk-win", mode === "diagram" || mode === "editor" || mode === "list");
  $("float-panel").classList.toggle("sk-edit-win", mode === "editor" || mode === "list");
  wireSpliceView(id, mode, splice, cables, pairs);
}

function spliceViewHtml(mode, data) {
  const splice = data.splice;
  const cables = data.cables || [];
  const pairs = data.pairs || [];
  const fields = fieldsFor(splice);
  const related = splice.related || [];
  const tabs = [["diagram", "Diagram"], ["editor", "Editor"], ["list", "List"], ["sheet", "Spreadsheet"]]
    .map(([key, caption]) => `<button type="button" class="sk-tab${mode === key ? " active" : ""}" data-sk="${key}">${caption}</button>`).join("");
  if (mode === "diagram") return spliceDiagramHtml(data);
  if (mode === "editor") return spliceEditorHtml(data);
  if (mode === "list") return spliceListHtml(data);
  return `
    <div class="sk">
      <div class="identify-tabs">${tabs}</div>
      <div class="sk-body">${spliceBody(mode, splice, cables, pairs, fields, related)}</div>
    </div>`;
}

function spliceBody(mode, splice, cables, pairs, fields, related) {
  if (mode === "editor") return "";
  if (mode === "list") {
    return `
      <table class="attr-table">
        <thead><tr><th>A Cable</th><th>A Fiber</th><th>B Cable</th><th>B Fiber</th><th>Kind</th></tr></thead>
        <tbody>
          ${pairs.map((pair) => `<tr>
            <td>${escapeHtml(cableName(cables, pair.aCableId))}</td><td>${pair.aFiber}</td>
            <td>${escapeHtml(cableName(cables, pair.bCableId))}</td><td>${pair.bFiber}</td>
            <td>${escapeHtml(pair.kind)}</td>
          </tr>`).join("") || `<tr><td colspan="5">No splices saved yet. Open Splice Key Editor to pair fibers.</td></tr>`}
        </tbody>
      </table>
      ${relatedBlock(related)}`;
  }
  if (mode === "sheet") return spliceSheetHtml(cables, pairs);
  return `<table class="attr-table"><tbody>${fields.map((field) => `<tr><th>${escapeHtml(field.caption)}</th><td>${escapeHtml(field.value)}</td></tr>`).join("")}</tbody></table>`;
}

function relatedBlock(related) {
  return `<h3 class="sk-h">Relations</h3>${related.length
    ? related.map((item) => `<button type="button" class="related-item" data-open="${item.id}">${objectIcon(item.xType)}<span><strong>${escapeHtml(item.typeLabel)} — ${escapeHtml(item.name || "")}</strong><small>${escapeHtml(roleLabel(item.role))}</small></span></button>`).join("")
    : `<p class="muted">No related objects.</p>`}`;
}

function cableName(cables, id) {
  return cables.find((cable) => cable.id === id)?.name || String(id || "");
}

function diagramText(value) {
  if (value === null || value === undefined) return "null";
  return String(value);
}

function focusedSplice(data) {
  const cards = Array.isArray(data.cards) && data.cards.length
    ? data.cards
    : [
      ...(data.splitters || []).map((item) => ({ kind: "splitter", ...item })),
      ...(data.spans || []).map((item) => ({ kind: "span", ...item, name: item.span || item.name }))
    ];
  const links = data.links || [];
  const connections = data.connections || [];
  const linked = new Set();
  for (const link of links) {
    linked.add(String(link.from));
    linked.add(String(link.to));
  }
  const drawn = cards.filter((card) => card.kind !== "splitter" || (card.ports || []).length > 0 || linked.has(String(card.name)));
  const focus = data.focusSpan ? String(data.focusSpan) : "";
  if (!focus) return { cards: drawn, links, connections, focus: "" };
  const names = new Set([focus]);
  for (const conn of connections) {
    if (String(conn.aSpan) === focus || String(conn.bSpan) === focus) {
      names.add(String(conn.aSpan));
      names.add(String(conn.bSpan));
    }
  }
  for (const link of links) {
    if (String(link.from) === focus || String(link.to) === focus) {
      names.add(String(link.from));
      names.add(String(link.to));
    }
  }
  return {
    focus,
    cards: drawn.filter((card) => names.has(String(card.name))),
    links: links.filter((link) => names.has(String(link.from)) && names.has(String(link.to))),
    connections: connections.filter((conn) => String(conn.aSpan) === focus || String(conn.bSpan) === focus)
  };
}

function spliceDiagramHtml(data) {
  const header = data.header || {};
  const shown = focusedSplice(data);
  const focus = shown.focus;
  const field = (caption, value) => `<div class="sk-row"><span class="sk-k">${caption}</span><b>${escapeHtml(value ?? "")}</b></div>`;
  return `
    <div class="sk-osp">
      <div class="sk-osp-toolbar">
        <button type="button" id="sk-png">Save as PNG</button>
        <button type="button" id="sk-history">Splice History</button>
      </div>
      <div class="sk-osp-info">
        ${field("Splice Point:", header.name)}
        ${field("Location:", header.location)}
        ${field("Address Notes:", header.addressNotes)}
        ${field("Manufacturer:", header.manufacturer)}
        ${field("Part Number:", header.partNumber)}
        <div class="sk-row"><span class="sk-k">Splice Comments:</span></div>
        <div class="sk-osp-comments">${escapeHtml(header.comments || "").replace(/\n/g, "<br>")}</div>
      </div>
      <div class="sk-osp-tree" data-links="${escapeHtml(JSON.stringify(shown.links || []))}">
        <div class="sk-osp-cards">
          ${shown.cards.map((card, index) => `
            <div class="sk-card ${card.kind}${focus && String(card.name) === focus ? " focus" : ""}" data-kind="${card.kind}" data-name="${escapeHtml(card.name)}" data-index="${index}">
              <div class="sk-card-body">
                <div><span class="sk-k">${card.kind === "splitter" ? "Splitter" : "Span"}:</span> ${escapeHtml(card.name)}</div>
                <div><span class="sk-k">Locate ID:</span> ${escapeHtml(diagramText(card.locateId))}</div>
                <div><span class="sk-k">Seq:</span> ${escapeHtml(diagramText(card.seq))}</div>
                <div><span class="sk-k">Count:</span> ${escapeHtml(card.count)}</div>
              </div>
              <div class="ports">${(card.ports || []).map((port) => {
                const range = String(port).match(/^(\d+)\s*-\s*(\d+)/);
                const from = range ? range[1] : "";
                const to = range ? range[2] : "";
                return `<div data-fiber-from="${from}" data-fiber-to="${to}">${escapeHtml(port)}</div>`;
              }).join("")}</div>
            </div>`).join("") || `<p class="muted">No splitters or spans at this enclosure.</p>`}
        </div>
        <svg class="sk-osp-braces" id="sk-braces"></svg>
      </div>
      <div class="sk-osp-hint" id="sk-link-hint">Hover a line to see which splitter connects to which span</div>
    </div>`;
}

function blank(value) {
  if (value === null || value === undefined || value === "") return "none";
  return String(value);
}

function cableColumn(cable) {
  return `<div class="sk-cable" data-cable="${cable.id}">
    <div class="sk-cable-name">${escapeHtml(cable.name)} · ${cable.fiberCount}F</div>
    ${cable.fibers.map((fiber) => `<div class="sk-fiber" data-cable="${cable.id}" data-fiber="${fiber.no}"><i style="background:${fiber.hex}"></i><span>F${fiber.no}</span><em>${fiber.color}</em></div>`).join("")}
  </div>`;
}

function fiberAnchor(left, right, cableId, fiberNo, fallbackSide) {
  const findSide = (list, side) => {
    let y = 36;
    for (const cable of list) {
      y += 28;
      for (const fiber of cable.fibers) {
        if (cable.id === cableId && fiber.no === fiberNo) return { x: side === "left" ? 8 : 252, y: y + 8, hex: fiber.hex };
        y += 22;
      }
      y += 16;
    }
    return null;
  };
  return findSide(left, "left") || findSide(right, "right") || (fallbackSide === "left" ? { x: 8, y: 40, hex: "#888" } : { x: 252, y: 40, hex: "#888" });
}

const SPLICE_TYPES = ["no splice", "fusion", "mechanical", "butt splice", "mass fuse", "patchcord", "pending", "proposed", "punch down", "rap ribb", "rotary", "Fast connector"];

const FIBER_CODES = ["bl", "or", "gr", "br", "sl", "wh", "rd", "bk", "yl", "vl", "rs", "aq"];

function fiberCaption(choice, number) {
  const value = Number(number);
  if (!choice || choice.kind !== "splitter") return String(number);
  if (value === 1) return "Input";
  return `Output ${value - 1}`;
}

function fiberOptionLabel(choice, number, showColor) {
  const value = Number(number);
  if (!Number.isFinite(value)) return String(number ?? "");
  if (!showColor) return String(value);
  const fiber = FIBER_CODES[(value - 1) % 12];
  const tube = FIBER_CODES[Math.floor((value - 1) / 12) % 12];
  return `${value}:(${tube}\\${fiber})`;
}

function splitterShortName(name) {
  const match = String(name || "").match(/1\s*x\s*\d+\s*splitter/i);
  if (!match) return String(name || "").split(" - ")[0];
  return match[0].replace(/\s*x\s*/i, "x").replace(/splitter/i, "Splitter");
}

function splitterCapacity(item) {
  const typeId = item?.properties?.xId ?? item?.properties?.value;
  const lookup = state.catalog.find((row) => row.object_type === "devicetypeid" && String(row.properties?.xId ?? row.properties?.value) === String(typeId));
  const capacity = Number(lookup?.properties?.capacity);
  if (capacity > 0) return capacity;
  const ratio = String(item?.name || "").match(/1\s*x\s*(\d+)/i);
  return ratio ? Number(ratio[1]) + 1 : 0;
}

function splitterTypeOptions() {
  const seen = new Set();
  return state.catalog
    .filter((item) => item.category === "material_type" && item.object_type === "PON Splitter Type")
    .map((item) => ({ ...item, capacity: splitterCapacity(item) }))
    .filter((item) => item.capacity > 0)
    .filter((item) => {
      const key = String(item.properties?.xId ?? item.name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function spanChoices(data) {
  const choices = [];
  const seen = new Set();
  for (const card of data.cards || []) {
    const count = Number(card.count) || 0;
    const cable = (data.cables || []).find((item) => String(item.sourceId) === String(card.name) || String(item.properties?.spanid) === String(card.name));
    const locate = card.locateId && card.locateId !== "null" ? card.locateId : "";
    const id = String(card.name);
    if (seen.has(id)) continue;
    seen.add(id);
    choices.push({
      id,
      kind: card.kind,
      count,
      featureId: cable?.id || null,
      label: card.kind === "splitter"
        ? (/splitter/i.test(String(card.name)) ? String(card.name) : `1x${Math.max(1, count - 1)} Splitter (${card.name})`)
        : (locate ? `${card.name} - ${locate}` : String(card.name))
    });
  }
  for (const cable of data.cables || []) {
    if (!cable.connected) continue;
    const spanId = String(cable.properties?.spanid || cable.sourceId || "");
    if (!spanId || seen.has(spanId)) continue;
    seen.add(spanId);
    const locate = cable.properties?.locateid;
    choices.push({
      id: spanId,
      kind: "span",
      count: cable.fiberCount || 0,
      featureId: cable.id,
      label: locate && locate !== "null" ? `${spanId} - ${locate}` : (cable.name || spanId)
    });
  }
  return choices;
}

function spliceEditorHtml(data) {
  const types = SPLICE_TYPES.map((type) => `<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join("");
  return `
    <div class="sk-edit">
      <div class="sk-osp-toolbar">
        <button type="button" id="sk-save" class="sk-icon" title="Save" aria-label="Save"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7l-4-4zm-5 16a3 3 0 1 1 0-6 3 3 0 0 1 0 6zM6 5h9v4H6V5z"/></svg></button>
        <button type="button" id="sk-delete" class="sk-icon" title="Delete" aria-label="Delete"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M6 7h12l-1 14H7L6 7zm3-3h6l1 2H8l1-2z"/></svg></button>
        <button type="button" id="sk-pon" class="sk-tool">PON Splitter</button>
        <button type="button" id="sk-history" class="sk-tool">Splice History</button>
      </div>
      <div class="sk-edit-form">
        <div class="sk-edit-grid sk-edit-head">
          <span></span><span>Cable Span</span><span>From</span><span>To</span><span>Splice Type</span><span>Tray</span>
        </div>
        <div class="sk-edit-grid">
          <label>Splice A</label>
          <div class="sk-span-cell"><button type="button" class="sk-pick" id="sk-a-pick" title="Show this cable on the map">⌖</button><select id="sk-a-span"></select></div>
          <select id="sk-a-from"></select>
          <select id="sk-a-to"></select>
          <select id="sk-type">${types}</select>
          <input id="sk-tray" value="">
        </div>
        <div class="sk-edit-grid">
          <label>Splice B</label>
          <div class="sk-span-cell"><button type="button" class="sk-pick" id="sk-b-pick" title="Show this cable on the map">⌖</button><select id="sk-b-span"></select></div>
          <select id="sk-b-from"></select>
          <select id="sk-b-to"></select>
          <div class="sk-checks">
            <label class="check"><input type="checkbox" id="sk-hide-used" checked> Hide Spliced Fibers</label>
            <label class="check"><input type="checkbox" id="sk-hide-route" checked> Hide Saved Route Fibers</label>
            <label class="check"><input type="checkbox" id="sk-hide-colors"> Hide Fiber Colors</label>
          </div>
        </div>
        <div class="sk-edit-actions">
          <button type="button" id="sk-apply">Add Splice</button>
          <button type="button" id="sk-clear">Clear Splice</button>
        </div>
      </div>
      <table class="attr-table sk-conn-table">
        <thead><tr><th>Span A</th><th>Span A From</th><th>Span A To</th><th>Span B</th><th>Span B From</th><th>Span B To</th><th>Splice Type</th><th>Tray</th></tr></thead>
        <tbody id="sk-conn-rows"></tbody>
      </table>
    </div>`;
}

function spliceListHtml(data) {
  const rows = focusedSplice(data).connections;
  return `
    <div class="sk-edit">
      <div class="sk-osp-toolbar">
        <button type="button" id="sk-to-diagram">Splice Key Diagram</button>
      </div>
      <table class="attr-table sk-conn-table">
        <thead><tr><th>Span A</th><th>Span A From</th><th>Span A To</th><th>Span B</th><th>Span B From</th><th>Span B To</th></tr></thead>
        <tbody>
          ${rows.map((conn) => `<tr>
            <td>${escapeHtml(conn.aSpan)}</td><td>${escapeHtml(conn.aFrom)}</td><td>${escapeHtml(conn.aTo)}</td>
            <td>${escapeHtml(conn.bSpan)}</td><td>${escapeHtml(conn.bFrom)}</td><td>${escapeHtml(conn.bTo)}</td>
          </tr>`).join("") || `<tr><td colspan="6">No splices stored for this object.</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

function pairRows(cables, pairs) {
  return pairs.map((pair, index) => `<tr>
    <td>${escapeHtml(cableName(cables, pair.aCableId))}</td><td>${pair.aFiber}</td>
    <td>${escapeHtml(cableName(cables, pair.bCableId))}</td><td>${pair.bFiber}</td>
    <td><button type="button" data-unpair="${index}">Remove</button></td>
  </tr>`).join("") || `<tr><td colspan="5">No pairs yet</td></tr>`;
}

function spliceSheetHtml(cables, pairs) {
  const rows = [];
  for (const cable of cables) {
    for (const fiber of cable.fibers) {
      const pair = pairs.find((item) => (item.aCableId === cable.id && item.aFiber === fiber.no) || (item.bCableId === cable.id && item.bFiber === fiber.no));
      const other = pair ? (pair.aCableId === cable.id ? { id: pair.bCableId, fiber: pair.bFiber } : { id: pair.aCableId, fiber: pair.aFiber }) : null;
      rows.push(`<tr>
        <td>${escapeHtml(cable.name)}</td>
        <td>F${fiber.no}</td>
        <td><i class="swatch" style="background:${fiber.hex}"></i> ${fiber.color}</td>
        <td>Tube ${fiber.tube}</td>
        <td>${other ? escapeHtml(cableName(cables, other.id)) : ""}</td>
        <td>${other ? `F${other.fiber}` : "unspliced"}</td>
      </tr>`);
    }
  }
  return `<table class="attr-table">
    <thead><tr><th>Cable</th><th>Fiber</th><th>Color</th><th>Buffer</th><th>Spliced to cable</th><th>Spliced to fiber</th></tr></thead>
    <tbody>${rows.join("") || `<tr><td colspan="6">No cable fibers at this splice.</td></tr>`}</tbody>
  </table>`;
}

function wireSpliceView(id, mode, splice, cables, pairs) {
  $("panel-body").querySelectorAll("[data-sk]").forEach((button) => {
    button.onclick = () => openSpliceView(id, button.dataset.sk);
  });
  $("panel-body").querySelectorAll("[data-open]").forEach((button) => {
    button.onclick = () => openFeature(Number(button.dataset.open), false, [splice]);
  });
  if (mode === "diagram") {
    requestAnimationFrame(() => {
      drawSpliceBraces();
      wireSpliceLinks();
    });
    const png = $("sk-png");
    if (png) png.onclick = () => saveDiagramPng(splice.name || "splice-key");
    const history = $("sk-history");
    if (history) {
      history.onclick = () => {
        const comments = state.spliceKey?.header?.comments || "No splice history stored for this enclosure.";
        openPanel("Splice History", `<div class="sk-osp-info"><pre class="sk-history">${escapeHtml(comments || "No splice history stored for this enclosure.")}</pre></div>
          <p class="muted" style="padding:8px 12px">${pairs.length} saved fiber pairs.</p>
          <div class="panel-actions" style="padding:0 12px 12px"><button type="button" id="sk-back">Back to diagram</button></div>`);
        $("sk-back").onclick = () => openSpliceView(id, "diagram");
      };
    }
    return;
  }
  if (mode === "list") {
    const back = $("sk-to-diagram");
    if (back) back.onclick = () => openSpliceView(id, "diagram");
    return;
  }
  if (mode !== "editor") return;
  wireSpliceEditor(id, state.spliceKey || { connections: [], cards: [], cables: [] });
}

function wireSpliceEditor(id, data) {
  const choices = spanChoices(data);
  const all = (data.connections || []).map((conn) => ({ ...conn }));
  const focus = data.focusSpan ? String(data.focusSpan) : "";
  const rows = () => focus ? all.filter((conn) => String(conn.aSpan) === focus || String(conn.bSpan) === focus) : all;
  let selected = -1;
  let selectedDetail = null;
  let dirty = false;
  const choiceById = (spanId) => choices.find((choice) => choice.id === String(spanId));
  const usedFibers = (spanId) => {
    const used = new Set();
    const skip = rows()[selected];
    for (const conn of all) {
      if (conn === skip) continue;
      for (const side of ["a", "b"]) {
        if (String(conn[`${side}Span`]) !== String(spanId)) continue;
        const from = Number(conn[`${side}From`]);
        const to = Number(conn[`${side}To`]);
        for (let fiber = Math.min(from, to); fiber <= Math.max(from, to); fiber += 1) used.add(fiber);
      }
    }
    return used;
  };
  const fillFibers = (select, spanId, selectedValue, minimum = 1) => {
    const choice = choiceById(spanId);
    const count = choice?.count || 0;
    const hide = $("sk-hide-used")?.checked;
    const showColor = !$("sk-hide-colors")?.checked;
    const used = hide ? usedFibers(spanId) : new Set();
    const floor = Math.max(1, Number(minimum) || 1);
    const options = [];
    for (let fiber = floor; fiber <= count; fiber += 1) {
      if (used.has(fiber) && Number(selectedValue) !== fiber) continue;
      options.push(`<option value="${fiber}">${escapeHtml(fiberOptionLabel(choice, fiber, showColor))}</option>`);
    }
    if (selectedValue && Number(selectedValue) > 0 && !options.some((option) => option.startsWith(`<option value="${selectedValue}">`))) {
      options.unshift(`<option value="${selectedValue}">${escapeHtml(fiberOptionLabel(choice, selectedValue, showColor))}</option>`);
    }
    select.innerHTML = options.join("");
    if (selectedValue && [...select.options].some((option) => option.value === String(selectedValue))) select.value = String(selectedValue);
    else if (select.options.length) select.selectedIndex = 0;
  };
  const fillSpans = (select, spanId) => {
    select.innerHTML = `<option value=""></option>` + choices.map((choice) => `<option value="${escapeHtml(choice.id)}">${escapeHtml(choice.label)}</option>`).join("");
    if (spanId) select.value = String(spanId);
  };
  const paintRows = () => {
    const body = $("sk-conn-rows");
    const connections = rows();
    const showColor = !$("sk-hide-colors")?.checked;
    const portLabel = (spanId, number) => fiberOptionLabel(choiceById(spanId), number, showColor);
    body.innerHTML = connections.map((conn, index) => `<tr data-conn="${index}" class="${index === selected ? "selected" : ""}">
      <td>${escapeHtml(conn.aSpan)}</td>
      <td>${escapeHtml(portLabel(conn.aSpan, conn.aFrom))}</td>
      <td>${escapeHtml(portLabel(conn.aSpan, conn.aTo))}</td>
      <td>${escapeHtml(conn.bSpan)}</td>
      <td>${escapeHtml(portLabel(conn.bSpan, conn.bFrom))}</td>
      <td>${escapeHtml(portLabel(conn.bSpan, conn.bTo))}</td>
      <td>${escapeHtml(conn.type || "")}</td>
      <td>${escapeHtml(conn.tray || "")}</td>
    </tr>`).join("") || `<tr><td colspan="8">No splices yet.</td></tr>`;
    body.querySelectorAll("[data-conn]").forEach((row) => {
      row.onclick = () => {
        selected = Number(row.dataset.conn);
        selectedDetail = null;
        const conn = rows()[selected];
        if (!conn) return;
        fillSpans($("sk-a-span"), conn.aSpan);
        fillSpans($("sk-b-span"), conn.bSpan);
        fillFibers($("sk-a-from"), conn.aSpan, conn.aFrom);
        fillFibers($("sk-a-to"), conn.aSpan, conn.aTo, conn.aFrom);
        fillFibers($("sk-b-from"), conn.bSpan, conn.bFrom);
        fillFibers($("sk-b-to"), conn.bSpan, conn.bTo, conn.bFrom);
        $("sk-type").value = conn.type || "fusion";
        $("sk-tray").value = conn.tray || "";
        paintRows();
      };
    });
    const detail = (side) => {
      const target = $(side === "a" ? "sk-a-rows" : "sk-b-rows");
      if (!target) return;
      const lines = [];
      connections.forEach((conn, index) => {
        const from = Number(conn[`${side}From`]);
        const to = Number(conn[`${side}To`]);
        for (let fiber = from; fiber <= to; fiber += 1) {
          const offset = fiber - from;
          const marked = selectedDetail && selectedDetail.index === index && selectedDetail.offset === offset && selectedDetail.side === side;
          const color = showColor ? fiberOptionLabel(choiceById(conn[`${side}Span`]), fiber, true).replace(/^\d+:/, "") : "";
          lines.push(`<tr data-conn="${index}" data-offset="${offset}" class="${marked ? "selected" : ""}"><td>${escapeHtml(conn[`${side}Span`])}</td><td>${escapeHtml(portLabel(conn[`${side}Span`], fiber))}</td><td>${escapeHtml(color)}</td></tr>`);
        }
      });
      target.innerHTML = lines.join("") || `<tr><td colspan="3">No fibers.</td></tr>`;
      target.querySelectorAll("[data-offset]").forEach((row) => {
        row.onclick = () => {
          selected = Number(row.dataset.conn);
          selectedDetail = { index: selected, offset: Number(row.dataset.offset), side };
          paintRows();
        };
      });
    };
    detail("a");
    detail("b");
  };
  const refreshSide = (side) => {
    const spanId = $(`sk-${side}-span`).value;
    const fromSelect = $(`sk-${side}-from`);
    const toSelect = $(`sk-${side}-to`);
    const previousTo = toSelect.value;
    fillFibers(fromSelect, spanId, fromSelect.value);
    const fromValue = Number(fromSelect.value);
    const toFloor = Number.isFinite(fromValue) && fromValue > 0 ? fromValue + 1 : 1;
    const keepTo = Number(previousTo) > fromValue ? previousTo : "";
    fillFibers(toSelect, spanId, keepTo, toFloor);
  };
  const showCable = (side) => {
    const choice = choiceById($(`sk-${side}-span`).value);
    if (choice?.featureId) showOnMap(choice.featureId);
  };
  fillSpans($("sk-a-span"), "");
  fillSpans($("sk-b-span"), "");
  $("sk-a-span").onchange = () => refreshSide("a");
  $("sk-b-span").onchange = () => refreshSide("b");
  $("sk-a-from").onchange = () => refreshSide("a");
  $("sk-b-from").onchange = () => refreshSide("b");
  $("sk-a-pick").onclick = () => showCable("a");
  $("sk-b-pick").onclick = () => showCable("b");
  $("sk-hide-used").onchange = () => { refreshSide("a"); refreshSide("b"); };
  $("sk-hide-colors").onchange = () => { refreshSide("a"); refreshSide("b"); paintRows(); };
  $("sk-pon").onclick = () => {
    if (dirty) {
      toast("Cannot add splitter, please save changes first");
      return;
    }
    openSplitterEditor(id);
  };
  $("sk-history").onclick = () => {
    const comments = data.header?.comments || "No splice history stored for this enclosure.";
    openPanel("Splice History", `<div class="sk-osp-info"><pre class="sk-history">${escapeHtml(comments)}</pre></div>
      <div class="panel-actions" style="padding:0 12px 12px"><button type="button" id="sk-back">Back to editor</button></div>`);
    $("sk-back").onclick = () => openSpliceView(id, "editor");
  };
  const clearSelections = () => {
    selected = -1;
    selectedDetail = null;
    fillSpans($("sk-a-span"), "");
    fillSpans($("sk-b-span"), "");
    $("sk-a-from").innerHTML = "";
    $("sk-a-to").innerHTML = "";
    $("sk-b-from").innerHTML = "";
    $("sk-b-to").innerHTML = "";
    paintRows();
  };
  const confirmRemove = async () => {
    const title = $("save-ask-title");
    const yes = $("save-ask-yes");
    const no = $("save-ask-no");
    const previousTitle = title.textContent;
    const previousYes = yes.textContent;
    const previousNo = no.textContent;
    title.textContent = "Warning";
    yes.textContent = "Delete";
    no.textContent = "Cancel";
    let confirmed = false;
    try {
      confirmed = await askSave("Are you sure you want to remove this splice?");
    } finally {
      title.textContent = previousTitle;
      yes.textContent = previousYes;
      no.textContent = previousNo;
    }
    return confirmed;
  };
  const dropFiber = (conn, offset) => {
    const span = conn.aTo - conn.aFrom;
    if (offset < 0 || offset > span) return;
    if (span === 0) {
      all.splice(all.indexOf(conn), 1);
      return;
    }
    if (offset === 0) {
      conn.aFrom += 1;
      conn.bFrom += 1;
      return;
    }
    if (offset === span) {
      conn.aTo -= 1;
      conn.bTo -= 1;
      return;
    }
    const right = { ...conn, aFrom: conn.aFrom + offset + 1, bFrom: conn.bFrom + offset + 1 };
    conn.aTo = conn.aFrom + offset - 1;
    conn.bTo = conn.bFrom + offset - 1;
    all.splice(all.indexOf(conn) + 1, 0, right);
  };
  const removeSelected = async () => {
    const current = selectedDetail ? rows()[selectedDetail.index] : rows()[selected];
    if (!current) {
      toast("No splice selected for deletion.");
      return;
    }
    if (!await confirmRemove()) return;
    if (selectedDetail) dropFiber(current, selectedDetail.offset);
    else all.splice(all.indexOf(current), 1);
    selected = -1;
    selectedDetail = null;
    dirty = false;
    paintRows();
    await api(`/api/features/${id}/splice-key`, { method: "PUT", body: JSON.stringify({ connections: all }) });
  };
  $("sk-delete").onclick = () => removeSelected();
  $("sk-clear").onclick = () => clearSelections();
  $("sk-apply").onclick = () => {
    const a = choiceById($("sk-a-span").value);
    const b = choiceById($("sk-b-span").value);
    if (!a || !b || !$("sk-a-from").value || !$("sk-a-to").value || !$("sk-b-from").value || !$("sk-b-to").value) {
      toast("Invalid Splice: Incomplete Information");
      return;
    }
    const conn = {
      aSpan: a.id,
      aKind: a.kind,
      aCount: a.count,
      aFrom: Number($("sk-a-from").value),
      aTo: Number($("sk-a-to").value),
      bSpan: b.id,
      bKind: b.kind,
      bCount: b.count,
      bFrom: Number($("sk-b-from").value),
      bTo: Number($("sk-b-to").value),
      type: $("sk-type").value,
      tray: $("sk-tray").value
    };
    if (conn.aTo <= conn.aFrom || conn.bTo <= conn.bFrom || conn.type === "no splice") {
      toast("Invalid Splice: Incomplete Information");
      return;
    }
    if (conn.aTo - conn.aFrom !== conn.bTo - conn.bFrom) {
      toast("Invalid Splice: range is different");
      return;
    }
    const current = rows()[selected];
    const overlaps = (spanId, from, to) => all.some((item) => item !== current && (
      (String(item.aSpan) === String(spanId) && Math.max(item.aFrom, from) <= Math.min(item.aTo, to))
      || (String(item.bSpan) === String(spanId) && Math.max(item.bFrom, from) <= Math.min(item.bTo, to))
    ));
    if (overlaps(conn.aSpan, conn.aFrom, conn.aTo) || overlaps(conn.bSpan, conn.bFrom, conn.bTo)) {
      toast("Invalid Splice: Duplicates");
      return;
    }
    if (current) Object.assign(current, conn);
    else all.push(conn);
    dirty = true;
    clearSelections();
  };
  $("sk-save").onclick = async () => {
    if (!dirty) {
      toast("There are no changes that need to be saved.");
      return;
    }
    await api(`/api/features/${id}/splice-key`, { method: "PUT", body: JSON.stringify({ connections: all }) });
    toast("Save Successful");
    openSpliceView(id, "diagram");
  };
  state.spliceEditorSync = {
    add(choice) {
      if (!choice || choices.some((item) => item.id === choice.id)) return;
      choices.push(choice);
      const a = $("sk-a-span");
      const b = $("sk-b-span");
      if (!a || !b) return;
      const aValue = a.value;
      const bValue = b.value;
      fillSpans(a, aValue);
      fillSpans(b, bValue);
    },
    remove(choiceId) {
      const index = choices.findIndex((item) => item.id === choiceId || item.label === choiceId);
      if (index >= 0) choices.splice(index, 1);
      const a = $("sk-a-span");
      const b = $("sk-b-span");
      if (!a || !b) return;
      fillSpans(a, a.value === choiceId ? "" : a.value);
      fillSpans(b, b.value === choiceId ? "" : b.value);
    }
  };
  paintRows();
  if (!can("network", "save")) {
    ["sk-a-span", "sk-b-span", "sk-a-from", "sk-a-to", "sk-b-from", "sk-b-to", "sk-type", "sk-tray", "sk-hide-used", "sk-hide-route", "sk-hide-colors"].forEach((inputId) => {
      const field = $(inputId);
      if (field) field.disabled = true;
    });
    $("sk-apply")?.remove();
    $("sk-clear")?.remove();
    $("sk-save")?.remove();
    $("sk-delete")?.remove();
    $("sk-pon")?.remove();
  }
}

function drawSpliceBraces() {
  const svg = $("sk-braces");
  const tree = document.querySelector(".sk-osp-tree");
  const splitters = [...document.querySelectorAll(".sk-card.splitter")];
  const spans = [...document.querySelectorAll(".sk-card.span")];
  const cards = [...document.querySelectorAll(".sk-card")];
  if (!svg || !tree || !cards.length) return;
  const treeBox = tree.getBoundingClientRect();
  const height = Math.max(treeBox.height, 80);
  const edge = (el, fromFiber, toFiber) => {
    const ports = [...el.querySelectorAll("[data-fiber-from]")];
    const port = ports.find((item) => {
      const start = Number(item.dataset.fiberFrom);
      const end = Number(item.dataset.fiberTo);
      return Number.isFinite(fromFiber) && start <= fromFiber && end >= (toFiber || fromFiber);
    });
    const box = (port || el).getBoundingClientRect();
    return {
      el,
      port,
      name: el.dataset.name || "",
      x: box.right - treeBox.left,
      y: box.top - treeBox.top + box.height / 2
    };
  };
  const nodes = cards.map((card) => edge(card));
  let pairs = [];
  let parsed = [];
  try { parsed = JSON.parse(tree.dataset.links || "[]"); } catch { parsed = []; }
  if (parsed.length) {
    for (const link of parsed) {
      const fromCard = cards.find((card) => card.dataset.kind === link.fromKind && card.dataset.name === String(link.from));
      const toCard = cards.find((card) => card.dataset.kind === link.toKind && card.dataset.name === String(link.to));
      if (!fromCard || !toCard) continue;
      pairs.push({
        splitter: edge(fromCard, Number(link.aFrom), Number(link.aTo)),
        span: edge(toCard, Number(link.bFrom), Number(link.bTo)),
        aFrom: link.aFrom,
        aTo: link.aTo,
        bFrom: link.bFrom,
        bTo: link.bTo
      });
    }
  } else if (splitters.length && spans.length) {
    const count = Math.max(splitters.length, spans.length);
    for (let i = 0; i < count; i += 1) {
      const splitter = edge(splitters[i % splitters.length]);
      const span = edge(spans[i % spans.length]);
      if (pairs.some((link) => link.splitter.el === splitter.el && link.span.el === span.el)) continue;
      pairs.push({ splitter, span });
    }
  } else {
    for (let i = 1; i < nodes.length; i += 1) pairs.push({ splitter: nodes[0], span: nodes[i] });
  }
  const routeBase = Math.max(...nodes.map((node) => node.x), 0) + 18;
  const needed = Math.ceil(routeBase + Math.max(pairs.length, 1) * 16 + 36);
  const width = Math.max(treeBox.width, needed, 360);
  tree.style.minWidth = `${width}px`;
  const panel = $("float-panel");
  if (panel && panel.classList.contains("sk-win") && !panel.classList.contains("sk-edit-win")) {
    const limit = Math.max(640, (panel.parentElement?.clientWidth || width) - 70);
    panel.style.width = `${Math.min(Math.max(width + 8, 720), limit)}px`;
  }
  svg.style.left = "0";
  svg.style.right = "auto";
  svg.style.width = `${width}px`;
  svg.style.height = `${height}px`;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  const color = "#7eb6d9";
  svg.innerHTML = pairs.map((link, index) => {
    const x = routeBase + index * 16;
    const d = `M${link.splitter.x},${link.splitter.y} H${x} V${link.span.y} H${link.span.x}`;
    const label = link.aFrom
      ? `${link.splitter.name} ${link.aFrom}-${link.aTo} → ${link.span.name} ${link.bFrom}-${link.bTo}`
      : `${link.splitter.name} → ${link.span.name}`;
    return `<g class="sk-conn" data-from="${escapeHtml(link.splitter.name)}" data-to="${escapeHtml(link.span.name)}" data-a-from="${link.aFrom ?? ""}" data-a-to="${link.aTo ?? ""}" data-b-from="${link.bFrom ?? ""}" data-b-to="${link.bTo ?? ""}" data-label="${escapeHtml(label)}">
      <path class="sk-link-hit" d="${d}" fill="none"/>
      <path class="sk-link" d="${d}" fill="none" stroke="${color}" stroke-width="2"/>
    </g>`;
  }).join("");
}

function wireSpliceLinks() {
  const hint = $("sk-link-hint");
  const idle = "Hover a line to see which splitter connects to which span";
  const markPort = (name, from, to) => {
    const card = [...document.querySelectorAll(".sk-card")].find((item) => item.dataset.name === name);
    if (!card || !Number.isFinite(from)) return;
    card.querySelectorAll("[data-fiber-from]").forEach((port) => {
      const start = Number(port.dataset.fiberFrom);
      const end = Number(port.dataset.fiberTo);
      if (start <= from && end >= to) port.classList.add("hot");
    });
  };
  const clearHot = () => {
    document.querySelectorAll(".sk-card, .sk-conn, .ports div").forEach((item) => item.classList.remove("hot"));
    if (hint) hint.textContent = idle;
  };
  const showConn = (conn) => {
    clearHot();
    conn.classList.add("hot");
    document.querySelectorAll(".sk-card").forEach((card) => {
      if (card.dataset.name === conn.dataset.from || card.dataset.name === conn.dataset.to) card.classList.add("hot");
    });
    markPort(conn.dataset.from, Number(conn.dataset.aFrom), Number(conn.dataset.aTo));
    markPort(conn.dataset.to, Number(conn.dataset.bFrom), Number(conn.dataset.bTo));
    if (hint) hint.textContent = conn.dataset.label;
  };
  document.querySelectorAll(".sk-conn").forEach((conn) => {
    conn.addEventListener("mouseenter", () => showConn(conn));
    conn.addEventListener("mouseleave", clearHot);
  });
  document.querySelectorAll(".sk-card").forEach((card) => {
    card.addEventListener("mouseenter", () => {
      clearHot();
      card.classList.add("hot");
      const touched = [...document.querySelectorAll(".sk-conn")].filter((conn) => conn.dataset.from === card.dataset.name || conn.dataset.to === card.dataset.name);
      touched.forEach((conn) => {
        conn.classList.add("hot");
        const other = conn.dataset.from === card.dataset.name ? conn.dataset.to : conn.dataset.from;
        document.querySelectorAll(".sk-card").forEach((item) => {
          if (item.dataset.name === other) item.classList.add("hot");
        });
      });
      if (hint) hint.textContent = touched[0]?.dataset.label || card.dataset.name;
    });
    card.addEventListener("mouseleave", clearHot);
  });
}

function saveDiagramPng(name) {
  drawSpliceBraces();
  const root = document.querySelector(".sk-osp");
  const header = document.querySelector("#float-panel.sk-win header");
  const svg = document.getElementById("sk-braces");
  if (!root) return;
  const rootBox = root.getBoundingClientRect();
  const headerBox = header ? header.getBoundingClientRect() : null;
  const svgBox = svg ? svg.getBoundingClientRect() : null;
  const tree = root.querySelector(".sk-osp-tree");
  const svgHeight = Number(svg?.getAttribute("height")) || 0;
  const width = Math.ceil(Math.max(
    root.scrollWidth,
    rootBox.width,
    tree?.scrollWidth || 0,
    svgBox ? (svgBox.left - rootBox.left + svgBox.width + 12) : 0,
    headerBox?.width || 0,
    520
  ));
  const headerH = headerBox ? Math.ceil(headerBox.height) : 0;
  const height = Math.ceil(headerH + Math.max(root.scrollHeight, rootBox.height, svgHeight + (tree ? tree.offsetTop : 0) + 24));
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  if (header) paintDiagramElement(ctx, header, headerBox, 0);
  paintDiagramElement(ctx, root, rootBox, headerH);
  if (svg) paintDiagramLinks(ctx, svg, rootBox, headerH);
  const link = document.createElement("a");
  link.download = `${String(name || "splice-key").replace(/\s+/g, "-")}-diagram.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

function paintDiagramElement(ctx, el, origin, offsetY) {
  if (!el || el.id === "sk-braces" || el.tagName === "svg" || el.tagName === "SVG") return;
  const box = el.getBoundingClientRect();
  const x = box.left - origin.left;
  const y = box.top - origin.top + offsetY;
  const style = getComputedStyle(el);
  const bg = style.backgroundColor;
  if (bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") {
    ctx.fillStyle = bg;
    const radius = parseFloat(style.borderTopLeftRadius) || 0;
    if (radius) {
      roundRect(ctx, x, y, box.width, box.height, radius);
      ctx.fill();
    } else ctx.fillRect(x, y, box.width, box.height);
  }
  const border = parseFloat(style.borderTopWidth) || 0;
  if (border && style.borderTopStyle !== "none") {
    ctx.strokeStyle = style.borderTopColor;
    ctx.lineWidth = border;
    const radius = parseFloat(style.borderTopLeftRadius) || 0;
    if (radius) {
      roundRect(ctx, x + border / 2, y + border / 2, box.width - border, box.height - border, radius);
      ctx.stroke();
    } else ctx.strokeRect(x + border / 2, y + border / 2, box.width - border, box.height - border);
  }
  ctx.font = style.font;
  ctx.fillStyle = style.color;
  ctx.textBaseline = "top";
  for (const node of el.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE) continue;
    const text = node.textContent.replace(/\s+/g, " ");
    if (!text.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const textBox = range.getBoundingClientRect();
    if (!textBox.width && !textBox.height) continue;
    ctx.fillText(text, textBox.left - origin.left, textBox.top - origin.top + offsetY);
  }
  for (const child of el.children) paintDiagramElement(ctx, child, origin, offsetY);
}

function paintDiagramLinks(ctx, svg, origin, offsetY) {
  const box = svg.getBoundingClientRect();
  ctx.save();
  ctx.translate(box.left - origin.left, box.top - origin.top + offsetY);
  ctx.lineJoin = "round";
  ctx.lineCap = "square";
  for (const path of svg.querySelectorAll("path.sk-link")) {
    const d = path.getAttribute("d");
    if (!d) continue;
    ctx.beginPath();
    ctx.strokeStyle = path.getAttribute("stroke") || "#7eb6d9";
    ctx.lineWidth = Number(path.getAttribute("stroke-width")) || 2;
    ctx.stroke(new Path2D(d));
  }
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function noteFor(feature) {
  if (!can("notes", "create")) return;
  openPanel("Field note", `
    <form id="note-form">
      ${row("Title", "title", feature.name || "Field note", true)}
      <div class="form-row"><label>Note</label><textarea name="body" required></textarea></div>
      <div class="panel-actions"><button class="primary" type="submit">Save</button></div>
    </form>`);
  $("note-form").onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    await api("/api/notes", {
      method: "POST",
      body: JSON.stringify({ networkId: state.network.id, featureId: feature.id, title: form.get("title"), body: form.get("body") })
    });
    closePanel();
  };
}

let windowZ = 6;

function claimWindow(win) {
  ["float-panel", "panel-title", "panel-body", "panel-close"].forEach((id) => {
    document.getElementById(id)?.removeAttribute("id");
  });
  win.id = "float-panel";
  const title = win.querySelector("h2");
  const body = win.querySelector(".win-body");
  const close = win.querySelector(".win-close");
  if (title) title.id = "panel-title";
  if (body) body.id = "panel-body";
  if (close) close.id = "panel-close";
}

function bringWindow(win) {
  windowZ += 1;
  win.style.zIndex = String(windowZ);
  claimWindow(win);
}

function syncWindowDock() {
  const dock = $("win-dock");
  if (!dock) return;
  dock.innerHTML = "";
  document.querySelectorAll("main .float-win.minimized").forEach((win) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = win.querySelector("h2")?.textContent || "Window";
    button.onclick = () => {
      win.classList.remove("minimized");
      bringWindow(win);
      syncWindowDock();
    };
    dock.appendChild(button);
  });
}

function closeWindow(win) {
  if (!win) return;
  const active = win.id === "float-panel";
  win.remove();
  syncWindowDock();
  if (!active) return;
  const rest = [...document.querySelectorAll("main .float-win")];
  if (rest.length) bringWindow(rest[rest.length - 1]);
}

function wireWindow(win) {
  const bar = win.querySelector("header");
  bar.addEventListener("mousedown", (event) => {
    bringWindow(win);
    if (event.target.closest("button")) return;
    const host = document.querySelector("main").getBoundingClientRect();
    const rect = win.getBoundingClientRect();
    const dx = event.clientX - rect.left;
    const dy = event.clientY - rect.top;
    const move = (ev) => {
      win.style.left = `${Math.min(Math.max(0, host.width - 80), Math.max(0, ev.clientX - host.left - dx))}px`;
      win.style.top = `${Math.min(Math.max(0, host.height - 36), Math.max(0, ev.clientY - host.top - dy))}px`;
      win.style.right = "auto";
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  });
  win.querySelector(".win-min").onclick = (event) => {
    event.stopPropagation();
    win.classList.toggle("minimized");
    syncWindowDock();
  };
  win.querySelector(".win-close").onclick = (event) => {
    event.stopPropagation();
    closeWindow(win);
  };
  win.querySelectorAll(".win-edge").forEach((edge) => {
    edge.addEventListener("mousedown", (event) => {
      if (!win.classList.contains("attr-win") && !win.classList.contains("port-list-win")) return;
      event.preventDefault();
      event.stopPropagation();
      bringWindow(win);
      const rect = win.getBoundingClientRect();
      const ox = event.clientX;
      const oy = event.clientY;
      const horizontal = edge.classList.contains("e") || edge.classList.contains("se");
      const vertical = edge.classList.contains("s") || edge.classList.contains("se");
      const move = (ev) => {
        if (horizontal) win.style.width = `${Math.max(360, rect.width + ev.clientX - ox)}px`;
        if (vertical) {
          win.style.height = `${Math.max(160, rect.height + ev.clientY - oy)}px`;
          win.style.maxHeight = "none";
          win.classList.add("user-sized");
        }
      };
      const up = () => {
        window.removeEventListener("mousemove", move);
        window.removeEventListener("mouseup", up);
      };
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
    });
  });
}

function openPanel(title, html, wide = false) {
  const win = document.createElement("section");
  win.className = "float-win";
  win.innerHTML = `<header><h2></h2><button type="button" class="win-min" title="Minimize">⌃</button><button type="button" class="win-close" title="Close">×</button></header><div class="win-body"></div><div class="win-edge e"></div><div class="win-edge s"></div><div class="win-edge se"></div>`;
  const count = document.querySelectorAll("main .float-win").length;
  win.style.left = `${140 + (count % 6) * 28}px`;
  win.style.top = `${64 + (count % 6) * 24}px`;
  win.style.right = "auto";
  document.querySelector("main").appendChild(win);
  wireWindow(win);
  bringWindow(win);
  $("panel-title").textContent = title;
  $("panel-body").innerHTML = html;
  const editor = String(html).includes("attr-editor");
  win.classList.toggle("wide", Boolean(wide) && !editor);
  win.classList.toggle("attr-win", editor);
  if (!String(html).includes("sk-osp")) win.classList.remove("sk-win");
  if (editor) win.classList.remove("sk-edit-win");
  win.hidden = false;
}
function closePanel() {
  let panel = $("float-panel");
  if (panel?.classList.contains("sel-win")) {
    panel = [...document.querySelectorAll("main .float-win")].reverse().find((win) => !win.classList.contains("sel-win")) || null;
  }
  if (!panel) return;
  if (panel.classList.contains("float-win")) closeWindow(panel);
  else {
    panel.hidden = true;
    panel.classList.remove("wide", "sk-win", "attr-win");
    panel.style.width = "";
  }
}

function rememberView() {
  if (!state.map || state.movingHistory) return;
  const center = state.map.getCenter();
  const view = { lat: center.lat(), lng: center.lng(), zoom: state.map.getZoom() };
  const last = state.history[state.history.length - 1];
  if (last && Math.abs(last.lat - view.lat) < 0.00001 && Math.abs(last.lng - view.lng) < 0.00001 && last.zoom === view.zoom) return;
  state.history.push(view);
  if (state.history.length > 40) state.history.shift();
  state.future = [];
  $("next-view").disabled = true;
}

function goView(view) {
  state.movingHistory = true;
  state.map.setCenter(view);
  state.map.setZoom(view.zoom);
  setTimeout(() => { state.movingHistory = false; }, 400);
}

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", async () => {
    const panel = button.dataset.panel;
    if (panel === "reports") {
      if (can("reports", "view")) await showReports();
      return;
    }
    if (panel === "users") {
      if (isAdmin()) await showUsers();
      return;
    }
    if (panel === "backend" && !isAdmin()) return;
    if (button.dataset.access && !can(button.dataset.access, "view")) return;
    const sub = document.querySelector(`.sub[data-for="${panel}"]`);
    if (sub) {
      sub.classList.toggle("open");
      button.classList.toggle("open");
      if (panel === "network") showPageUrl("/network");
      if (panel === "backend") showPageUrl("/backend");
      return;
    }
    if (panel === "log") showLog();
    if (panel === "preferences") showSettings();
  });
});

$("network-list").addEventListener("click", (event) => {
  const id = Number(event.target.closest("button")?.dataset.network);
  const network = state.networks.find((item) => item.id === id);
  if (!network) return;
  state.network = network;
  $("network-badge").textContent = network.name;
  showMapView();
  drawBoundary();
  const bounds = boundsOf(network.boundary);
  if (bounds) state.map.fitBounds(bounds);
  loadFeatures();
});

$("backend-list")?.addEventListener("click", (event) => {
  if (!isAdmin()) return;
  const btn = event.target.closest("button");
  if (!btn || !$("backend-list").contains(btn)) return;
  const page = backendPagePath(btn);
  if (page) showPageUrl(page);
  if (btn.dataset.typeKey) {
    openTypeTable(btn.dataset.typeKey);
    return;
  }
  if (btn.dataset.attrName) {
    showAttributes(btn.dataset.attrName);
    return;
  }
  if (btn.dataset.defaultName) {
    showCatalog("default_type", btn.dataset.defaultName);
    return;
  }
  if (btn.dataset.lookupKey) {
    showCatalog("osp_lookup", btn.dataset.lookupKey);
    return;
  }
  if (btn.dataset.themeKey) {
    showTheme(btn.dataset.themeKey);
    return;
  }
  if (btn.dataset.ospiStyle) {
    showOspiStyles(btn.dataset.ospiStyle);
    return;
  }
  if (btn.dataset.customStyle) {
    showCustomStyles(btn.dataset.customStyle);
    return;
  }
  if (!btn.id || !btn.id.endsWith("-tab")) return;
  const panel = btn.nextElementSibling;
  if (!panel || !panel.classList.contains("sub")) return;
  const open = !panel.classList.contains("open");
  const list = $("backend-list");
  list.querySelectorAll(":scope > .backend-tab-block > .sub").forEach((el) => el.classList.remove("open"));
  list.querySelectorAll(":scope > .backend-tab-block > .backend-tab").forEach((el) => el.classList.remove("open"));
  if (open) {
    if (panel.children.length) panel.classList.add("open");
    btn.classList.add("open");
    if (btn.id === "backend-attributes-tab") showAttributes(ATTRIBUTE_MENU[0]);
    if (btn.id === "backend-defaults-tab") showDefaultNames();
    if (btn.id === "backend-dropdowns-tab") showDropdowns();
    if (btn.id === "backend-ospi-style-tab") showOspiStyles();
    if (btn.id === "backend-custom-style-tab") showCustomStyles();
  }
});

async function showDefaultNames() {
  const existing = document.querySelector("main .float-win.default-name-win");
  if (existing) {
    existing.classList.remove("minimized");
    bringWindow(existing);
    syncWindowDock();
    return;
  }
  let rows = [];
  try {
    rows = await api("/api/default-names");
  } catch (error) {
    toast(error.message || "Default names were not found.");
    return;
  }
  let selected = 0;
  const draw = () => {
    const body = $("panel-body")?.querySelector(".default-name-body");
    if (!body) return;
    body.innerHTML = rows.map((row, index) => `<tr data-row="${index}">
      <td>${escapeHtml(row.s3 || row.name || "")}</td>
      <td><input type="text" data-field="s2" value="${escapeHtml(row.s2 || "")}"></td>
      <td><input type="number" data-field="n1" value="${escapeHtml(row.n1 == null ? "" : String(row.n1))}"></td>
    </tr>`).join("") || `<tr><td colspan="3">No records.</td></tr>`;
    body.querySelectorAll("tr[data-row]").forEach((tr) => {
      tr.classList.toggle("selected", Number(tr.dataset.row) === selected);
      tr.onclick = () => {
        selected = Number(tr.dataset.row);
        body.querySelectorAll("tr").forEach((item) => item.classList.toggle("selected", item === tr));
      };
    });
    body.querySelectorAll("input").forEach((control) => {
      const apply = () => {
        const index = Number(control.closest("tr")?.dataset.row);
        if (!Number.isFinite(index) || !rows[index]) return;
        selected = index;
        if (control.dataset.field === "n1") rows[index].n1 = control.value === "" ? null : Number(control.value);
        else rows[index][control.dataset.field] = control.value;
        body.querySelectorAll("tr").forEach((item) => item.classList.toggle("selected", Number(item.dataset.row) === selected));
      };
      control.onchange = apply;
      control.oninput = apply;
      control.onblur = async () => {
        apply();
        try {
          await api("/api/default-names", {
            method: "PUT",
            body: JSON.stringify({ networkId: state.network?.id, rows })
          });
        } catch (error) {
          toast(error.message || "Default names were not saved.");
        }
      };
    });
  };
  openPanel("DEFAULT NETWORK OBJECT NAME", `
    <div class="type-table default-name-table">
      <div class="type-grid-wrap">
        <table class="type-grid default-name-grid">
          <thead><tr><th></th><th></th><th></th></tr></thead>
          <tbody class="default-name-body"></tbody>
        </table>
      </div>
    </div>`, true);
  $("float-panel")?.classList.add("type-win", "default-name-win");
  draw();
}

async function showDropdowns(typeName) {
  let names = [];
  try {
    names = await api("/api/dropdowns");
  } catch (error) {
    toast(error.message || "Dropdowns were not found.");
    return;
  }
  const selectedName = typeName && names.some((item) => item.name === typeName) ? typeName : (names[0]?.name || "");
  const canEdit = can("types", "save") || can("types", "edit") || can("types", "create");
  let win = document.querySelector("main .float-win.dropdown-win");
  if (!win) {
    openPanel("DROPDOWNS", `
      <div class="attr-split">
        <div class="attr-split-list" id="dropdown-object-list">
          ${names.map((item) => `<button type="button" data-dropdown-pick="${escapeHtml(item.name)}">${escapeHtml(item.name)}</button>`).join("")}
        </div>
        <div class="attr-split-main">
          <div class="type-table attr-def-table">
            <div class="type-toolbar attr-toolbar">
              ${canEdit ? `<button type="button" id="dropdown-add" class="attr-tb-icon" title="Add" aria-label="Add"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg></button>
              <button type="button" id="dropdown-delete" class="attr-tb-icon" title="Delete" aria-label="Delete"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M6 7h12l-1 14H7L6 7zm3-3h6l1 2H8l1-2z"/></svg></button>` : ""}
            </div>
            <div class="type-grid-wrap">
              <table class="type-grid dropdown-grid">
                <thead><tr><th>Value</th><th>Color</th></tr></thead>
                <tbody class="dropdown-grid-body"></tbody>
              </table>
            </div>
          </div>
        </div>
      </div>`, true);
    win = $("float-panel");
    win?.classList.add("type-win", "dropdown-win", "attr-def-win");
  } else {
    bringWindow(win);
  }
  if (!win) return;
  win._dropdown = win._dropdown || { name: "", rows: [], selected: null };
  const saveItems = async () => {
    const name = win._dropdown.name;
    if (!name) return;
    const rows = (win._dropdown.rows || []).filter((row) => String(row.s2 || row.name || "").trim() !== "");
    await api("/api/dropdowns/items", {
      method: "PUT",
      body: JSON.stringify({ networkId: state.network?.id, name, rows })
    });
    await refreshBackendSettings();
  };
  const draw = () => {
    const rows = win._dropdown.rows || [];
    const body = win.querySelector(".dropdown-grid-body");
    if (!body) return;
    body.innerHTML = rows.map((row, index) => `<tr data-row="${index}">
      <td><input type="text" data-field="s2" value="${escapeHtml(row.s2 || row.name || "")}"></td>
      <td><input type="text" data-field="s3" value="${escapeHtml(row.s3 || "")}"></td>
    </tr>`).join("") || `<tr><td colspan="2">No records.</td></tr>`;
    body.querySelectorAll("tr[data-row]").forEach((tr) => {
      tr.classList.toggle("selected", Number(tr.dataset.row) === win._dropdown.selected);
      tr.onclick = () => {
        win._dropdown.selected = Number(tr.dataset.row);
        body.querySelectorAll("tr").forEach((item) => item.classList.toggle("selected", item === tr));
      };
    });
    body.querySelectorAll("input").forEach((control) => {
      const apply = () => {
        const index = Number(control.closest("tr")?.dataset.row);
        if (!Number.isFinite(index) || !win._dropdown.rows[index]) return;
        win._dropdown.selected = index;
        win._dropdown.rows[index][control.dataset.field] = control.value;
        if (control.dataset.field === "s2") win._dropdown.rows[index].name = control.value;
        body.querySelectorAll("tr").forEach((item) => item.classList.toggle("selected", Number(item.dataset.row) === index));
      };
      control.onchange = apply;
      control.oninput = apply;
      control.onblur = async () => {
        apply();
        try { await saveItems(); } catch (error) { toast(error.message || "The dropdown was not saved."); }
      };
    });
  };
  win.querySelectorAll("[data-dropdown-pick]").forEach((btn) => {
    btn.classList.toggle("selected", btn.dataset.dropdownPick === selectedName);
    btn.onclick = () => {
      if (btn.dataset.dropdownPick !== win._dropdown.name) showDropdowns(btn.dataset.dropdownPick);
    };
  });
  const add = win.querySelector("#dropdown-add");
  if (add) add.onclick = async () => {
    if (!win._dropdown.name) {
      toast("Select a dropdown.");
      return;
    }
    win._dropdown.rows = win._dropdown.rows || [];
    win._dropdown.rows.push({ s1: win._dropdown.name, s2: "New Dropdown Item", s3: "", name: "New Dropdown Item" });
    win._dropdown.selected = win._dropdown.rows.length - 1;
    draw();
    try {
      await saveItems();
    } catch (error) {
      toast(error.message || "The dropdown was not added.");
      return;
    }
    const input = win.querySelector(`.dropdown-grid-body tr[data-row="${win._dropdown.selected}"] input[data-field="s2"]`);
    if (input) {
      input.focus();
      input.select();
    }
  };
  const drop = win.querySelector("#dropdown-delete");
  if (drop) drop.onclick = async () => {
    const index = win._dropdown.selected;
    if (!Number.isFinite(index) || !win._dropdown.rows[index]) {
      toast("Select a row.");
      return;
    }
    win._dropdown.rows.splice(index, 1);
    win._dropdown.selected = win._dropdown.rows.length ? Math.min(index, win._dropdown.rows.length - 1) : null;
    try {
      await saveItems();
      draw();
    } catch (error) {
      toast(error.message || "The dropdown was not deleted.");
    }
  };
  if (win._dropdown.name !== selectedName) win._dropdown.selected = null;
  win._dropdown.name = selectedName;
  try {
    win._dropdown.rows = selectedName ? await api(`/api/dropdowns/items?name=${encodeURIComponent(selectedName)}`) : [];
  } catch (error) {
    win._dropdown.rows = [];
    toast(error.message || "Dropdown items were not found.");
  }
  draw();
}

function showCatalog(category, objectType) {
  if (category === "default_type" && DEFAULT_TYPE_OPTIONS[objectType]) {
    const options = DEFAULT_TYPE_OPTIONS[objectType];
    const current = (state.settings.defaultTypes && state.settings.defaultTypes[objectType]) || DEFAULT_TYPE_CURRENT[objectType] || "";
    openPanel(`Select the default type for ${objectType.replace(/ Type$/, "")}`, `
      <form id="catalog-form">
        <div class="form-row"><label>Type</label>
          <select name="name">
            <option value=""></option>
            ${options.map((name) => `<option ${name === current ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}
          </select>
        </div>
        ${objectType === "Duct Bank Type" ? `<div class="panel-actions"><button type="button" id="duct-section">Open Duct Bank Cross Section Editor</button></div>` : ""}
        ${can("types", "save") || can("types", "edit") ? `<div class="panel-actions"><button class="primary" type="submit">Select</button></div>` : `<p class="muted">Choosing a default type is turned off for your account.</p>`}
      </form>`);
    const form = $("panel-body").querySelector("form");
    const section = form.querySelector("#duct-section");
    if (section) section.onclick = () => openPanel("Duct Bank Cross Section Editor", `<p class="muted">No duct bank cross section is stored for this network.</p>`);
    if (!form.querySelector("[type=submit]")) return;
    form.onsubmit = async (event) => {
      event.preventDefault();
      state.settings.defaultTypes = state.settings.defaultTypes || {};
      state.settings.defaultTypes[objectType] = new FormData(event.target).get("name") || "";
      await api("/api/settings", { method: "PUT", body: JSON.stringify({ defaultTypes: state.settings.defaultTypes }) });
      renderSidebar();
      closePanel();
    };
    return;
  }
  const items = state.catalog.filter((item) => item.category === category && item.object_type === objectType);
  openPanel(objectType, `
    <div id="catalog-items">${items.map((item) => `<div class="list-card"><strong>${escapeHtml(item.name)}</strong></div>`).join("") || `<p class="muted">None saved yet.</p>`}</div>`);
}

function materialTypeSpec(key) {
  return MATERIAL_TYPES.find((item) => item.key === key);
}

function materialTypeOptions(spec, field, current) {
  const source = spec.selects && spec.selects[field];
  if (!source) return null;
  let options = Array.isArray(source)
    ? source
    : (state.lookups[source] || []).map((item) => item.value || item.label);
  if (source === "manufacturer" && !options.length) options = MAKERS;
  const list = [""].concat(options.filter((item) => String(item) !== ""));
  const value = current == null ? "" : String(current);
  if (value && !list.includes(value)) list.splice(1, 0, value);
  return list;
}

function materialTypeValue(row, field) {
  if (!row) return "";
  const value = row[field];
  return value == null ? "" : String(value);
}

async function openTypeTable(key) {
  const spec = materialTypeSpec(key);
  if (!spec) return;
  document.querySelectorAll("main .float-win.type-win").forEach((win) => closeWindow(win));
  const rows = await api(`/api/material-types/${spec.key}`);
  let selected = null;
  const draw = () => {
    const filter = $("type-filter");
    const fieldSelect = $("panel-body")?.querySelector(".type-search select");
    const text = String(filter?.value || "").trim().toLowerCase();
    const field = fieldSelect && fieldSelect.selectedIndex > 0 ? spec.fields[fieldSelect.selectedIndex - 1] : "";
    const shown = rows.filter((row) => {
      if (!text) return true;
      if (field) return materialTypeValue(row, field).toLowerCase().includes(text);
      return spec.fields.some((name) => materialTypeValue(row, name).toLowerCase().includes(text));
    });
    $("panel-body").querySelector(".type-grid-body").innerHTML = shown.map((row) => `<tr data-row-id="${row.id}">${spec.fields.map((field) => `<td>${escapeHtml(materialTypeValue(row, field))}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${spec.fields.length}">No records.</td></tr>`;
    $("panel-body").querySelectorAll(".type-grid-body tr[data-row-id]").forEach((tr) => {
      tr.onclick = () => {
        selected = rows.find((row) => String(row.id) === tr.dataset.rowId) || null;
        $("panel-body").querySelectorAll(".type-grid-body tr").forEach((item) => item.classList.toggle("selected", item === tr));
      };
      tr.ondblclick = () => openTypeEditor(spec, selected, rows);
    });
  };
  openPanel(spec.label.toUpperCase(), `
    <div class="type-table">
      <div class="type-toolbar">
        ${can("types", "create") ? `<button type="button" id="type-new">New</button>` : ""}
        ${can("types", "edit") ? `<button type="button" id="type-edit">Edit</button>` : ""}
        ${spec.key === "devicetype" ? `<button type="button" id="type-strands">Strands</button><button type="button" id="type-connectivity">Connectivity</button>` : ""}
        ${can("types", "delete") ? `<button type="button" id="type-delete-row">Delete</button>` : ""}
        <label class="type-search"><select><option>All Fields</option>${spec.fields.map((field) => `<option>${escapeHtml(field)}</option>`).join("")}</select>
        <input id="type-filter" placeholder="Search"></label>
      </div>
      <div class="type-grid-wrap">
        <table class="type-grid">
          <thead><tr>${spec.fields.map((field) => `<th>${escapeHtml(field)}</th>`).join("")}</tr></thead>
          <tbody class="type-grid-body"></tbody>
        </table>
      </div>
    </div>`, true);
  $("float-panel")?.classList.add("type-win");
  draw();
  const filter = $("type-filter");
  if (filter) filter.oninput = () => draw();
  const fieldSelect = $("panel-body")?.querySelector(".type-search select");
  if (fieldSelect) fieldSelect.onchange = () => draw();
  const create = $("type-new");
  if (create) create.onclick = () => openTypeEditor(spec, null, rows);
  const edit = $("type-edit");
  if (edit) edit.onclick = () => {
    if (!selected) {
      toast("Select a record to edit");
      return;
    }
    openTypeEditor(spec, selected, rows);
  };
  const drop = $("type-delete-row");
  if (drop) drop.onclick = async () => {
    if (!selected) {
      toast("Select a record to delete");
      return;
    }
    try {
      await api(`/api/material-types/${selected.id}`, { method: "DELETE" });
      await refreshBackendSettings();
      toast("The record was deleted.");
      openTypeTable(spec.key);
    } catch (error) {
      toast(error.message || "The record was not deleted.");
    }
  };
  const strands = $("type-strands");
  if (strands) strands.onclick = () => {
    if (!selected) {
      toast("Select a record");
      return;
    }
    openSplitterStrands(selected);
  };
  const connectivity = $("type-connectivity");
  if (connectivity) connectivity.onclick = () => {
    if (!selected) {
      toast("Select a record");
      return;
    }
    openSplitterConnectivity(selected);
  };
}

function splitterTermTypes(rows) {
  const list = [];
  for (const row of rows || []) {
    const value = row.termType || row.conntypez;
    if (value && !list.includes(value)) list.push(value);
  }
  if (!list.includes("pigtail")) list.unshift("pigtail");
  return list;
}

function splitterStrands(record) {
  if (Array.isArray(record.strands) && record.strands.length) {
    return record.strands.map((row, index) => ({
      num: Number(row.num || index + 1),
      label: row.label || row.conntypea || "",
      termType: row.termType || row.termtype || row.conntypez || "pigtail",
      strandid: row.strandid
    })).sort((left, right) => left.num - right.num);
  }
  const count = Number(record.capacity) || Number(record.power_draw_units) + 1 || 0;
  const rows = [];
  if (count > 0) rows.push({ num: 1, label: "Input", termType: "pigtail" });
  for (let index = 1; index < count; index += 1) {
    rows.push({ num: index + 1, label: `Output ${index}`, termType: "pigtail" });
  }
  return rows;
}

function splitterConnections(record) {
  const strands = splitterStrands(record);
  const saved = Array.isArray(record.connections) ? record.connections : [];
  return strands.map((row, index) => {
    const match = saved.find((item) =>
      Number(item.x_id_a) === Number(row.strandid)
      || Number(item.num) === Number(row.num)
      || String(item.label) === String(row.label)
    );
    const connectionType = match?.inorout || match?.connectionType || (index === 0 ? "input" : "split");
    const loss = match?.lossdb ?? match?.loss;
    return {
      num: row.num,
      label: row.label,
      groupId: match?.idx ?? match?.groupId ?? 2,
      connectionType,
      loss: connectionType === "input" ? "--------" : (loss ?? "0")
    };
  });
}

async function saveSplitterType(record, extra) {
  const fields = { ...record, ...extra };
  await api(`/api/material-types/${record.id}`, { method: "PUT", body: JSON.stringify({ fields }) });
  Object.assign(record, extra);
}

function openSplitterStrands(record) {
  let rows = splitterStrands(record);
  let selected = null;
  const title = `${String(record.description || record.name || "SPLITTER").toUpperCase()} - STRANDS`;
  openPanel(title, `
    <div class="type-table">
      <div class="type-toolbar">
        <button type="button" id="strand-refresh" title="Refresh">↻</button>
        ${can("types", "edit") ? `<button type="button" id="strand-add" title="Add">+</button>` : ""}
        ${can("types", "delete") ? `<button type="button" id="strand-drop" title="Delete">Delete</button>` : ""}
      </div>
      <div class="type-grid-wrap">
        <table class="type-grid">
          <thead><tr><th>#</th><th>Label</th><th>Term. Type</th></tr></thead>
          <tbody class="type-grid-body"></tbody>
        </table>
      </div>
    </div>`, true);
  const win = $("float-panel");
  win.classList.add("strand-win");
  const body = win.querySelector(".win-body");
  const draw = () => {
    const terms = splitterTermTypes(rows);
    body.querySelector(".type-grid-body").innerHTML = rows.map((row, index) => `<tr data-row="${index}" class="${selected === index ? "selected" : ""}">
      <td>${escapeHtml(row.num)}</td>
      <td><input data-field="label" value="${escapeHtml(row.label)}"></td>
      <td><select data-field="termType">${terms.map((term) => `<option value="${escapeHtml(term)}" ${term === row.termType ? "selected" : ""}>${escapeHtml(term)}</option>`).join("")}</select></td>
    </tr>`).join("");
    body.querySelectorAll(".type-grid-body tr").forEach((tr) => {
      const index = Number(tr.dataset.row);
      tr.onclick = () => {
        selected = index;
        body.querySelectorAll(".type-grid-body tr").forEach((item) => item.classList.toggle("selected", item === tr));
      };
      tr.querySelectorAll("input, select").forEach((control) => {
        control.onchange = async () => {
          rows[index][control.dataset.field] = control.value;
          try {
            await saveSplitterType(record, { strands: rows });
          } catch (error) {
            toast(error.message || "The strand was not saved.");
          }
        };
      });
    });
  };
  draw();
  body.querySelector("#strand-refresh").onclick = () => {
    rows = splitterStrands(record);
    selected = null;
    draw();
  };
  const add = body.querySelector("#strand-add");
  if (add) add.onclick = async () => {
    const outputs = rows.filter((row) => String(row.label).startsWith("Output")).length;
    rows.push({
      num: rows.length + 1,
      label: rows.length ? `Output ${outputs + 1}` : "Input",
      termType: "pigtail"
    });
    rows.forEach((row, index) => { row.num = index + 1; });
    selected = rows.length - 1;
    try {
      await saveSplitterType(record, { strands: rows });
      draw();
    } catch (error) {
      toast(error.message || "The strand was not saved.");
    }
  };
  const drop = body.querySelector("#strand-drop");
  if (drop) drop.onclick = async () => {
    if (selected == null) {
      toast("Select a strand");
      return;
    }
    rows.splice(selected, 1);
    rows.forEach((row, index) => { row.num = index + 1; });
    selected = null;
    try {
      await saveSplitterType(record, { strands: rows });
      draw();
    } catch (error) {
      toast(error.message || "The strand was not deleted.");
    }
  };
}

function openSplitterConnectivity(record) {
  let rows = splitterConnections(record);
  const title = `${String(record.description || record.xName || "SPLITTER").toUpperCase()} - ${String(record.manufacturer || "").toUpperCase()} - ${String(record.model_number || "none").toUpperCase()} - CONNECTIVITY`;
  const strandOptions = () => rows.map((row) => `<option value="${escapeHtml(row.label)}">${escapeHtml(row.num)}: ${escapeHtml(row.label)}</option>`).join("");
  openPanel(title, `
    <div class="type-table splitter-conn">
      <div class="type-toolbar conn-fields">
        <label>Input Strand:<select id="conn-in">${strandOptions()}</select></label>
        <label>Output Strand:<select id="conn-out"><option value=""></option>${strandOptions()}</select></label>
        <label>Connection Type:<select id="conn-type"><option>Splitter</option><option>split</option><option>input</option></select></label>
        <label>Loss dB:<input id="conn-loss" value="0.0"></label>
      </div>
      <div class="type-grid-wrap">
        <table class="type-grid">
          <thead><tr><th>#: Label</th><th>Connection Group ID</th><th>Connection Type</th><th>Loss Ratio (db)</th></tr></thead>
          <tbody class="type-grid-body"></tbody>
        </table>
      </div>
    </div>`, true);
  const win = $("float-panel");
  win.classList.add("conn-win");
  const body = win.querySelector(".win-body");
  const draw = () => {
    body.querySelector(".type-grid-body").innerHTML = rows.map((row) => `<tr data-label="${escapeHtml(row.label)}">
      <td>${escapeHtml(row.num)}: ${escapeHtml(row.label)}</td>
      <td>${escapeHtml(row.groupId)}</td>
      <td>${escapeHtml(row.connectionType)}</td>
      <td>${escapeHtml(row.loss)}</td>
    </tr>`).join("");
  };
  const apply = async () => {
    const output = body.querySelector("#conn-out").value;
    if (!output) return;
    const typeValue = body.querySelector("#conn-type").value;
    const loss = body.querySelector("#conn-loss").value;
    const row = rows.find((item) => item.label === output);
    if (!row) return;
    row.connectionType = typeValue === "Splitter" ? "split" : typeValue;
    row.loss = loss;
    row.groupId = 2;
    try {
      await saveSplitterType(record, { connections: rows, strands: splitterStrands(record) });
      draw();
    } catch (error) {
      toast(error.message || "The connection was not saved.");
    }
  };
  draw();
  body.querySelector("#conn-out").onchange = apply;
  body.querySelector("#conn-type").onchange = apply;
  body.querySelector("#conn-loss").onchange = apply;
}

function openTypeEditor(spec, record, rows) {
  const creating = !record;
  const nextId = creating
    ? Math.max(0, ...rows.map((row) => Number(row[spec.idField] ?? row.xId ?? -1)).filter((value) => Number.isFinite(value))) + 1
    : Number(record[spec.idField] ?? record.xId ?? 0);
  const values = { ...(record || {}) };
  if (creating) {
    values[spec.idField] = nextId;
    values.xId = nextId;
    values.xType = spec.key;
  }
  const control = (field) => {
    const current = materialTypeValue(values, field);
    const locked = field === spec.idField;
    const options = materialTypeOptions(spec, field, current);
    if (options) {
      return `<select name="${escapeHtml(field)}" ${locked ? "disabled" : ""}>${options.map((option) => `<option value="${escapeHtml(option)}" ${option === current ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}</select>`;
    }
    return `<input name="${escapeHtml(field)}" type="text" value="${escapeHtml(current)}" ${locked ? "readonly" : ""}>`;
  };
  openPanel(`${spec.label.toUpperCase()} (${nextId})`, `
    <form id="type-form" class="type-form attr-editor">
      ${spec.fields.map((field) => `<div class="attr-row"><label>${escapeHtml(field)}</label>${control(field)}</div>`).join("")}
      <p class="attr-note"></p>
      <div class="attr-footer">
        <button type="button" class="attr-cancel">Cancel</button>
        ${(creating ? can("types", "create") : can("types", "edit")) ? `<button class="primary" type="submit">Save</button>` : ""}
        ${!creating && can("types", "delete") ? `<button type="button" id="type-delete">Delete</button>` : ""}
      </div>
    </form>`);
  const form = $("type-form");
  const note = (text) => {
    const el = form.querySelector(".attr-note");
    if (el) el.textContent = text || "";
  };
  form.querySelector(".attr-cancel").onclick = () => closeWindow(form.closest(".float-win"));
  const remove = form.querySelector("#type-delete");
  if (remove) {
    remove.onclick = async () => {
      try {
        await api(`/api/material-types/${record.id}`, { method: "DELETE" });
        await refreshBackendSettings();
        closeWindow(form.closest(".float-win"));
        openTypeTable(spec.key);
      } catch (error) {
        note(error.message || "The record was not deleted.");
      }
    };
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target).entries());
    const fields = { ...values };
    for (const field of spec.fields) {
      let value = data[field];
      if (MATERIAL_TYPE_NUMBERS.has(field)) value = value === "" ? null : Number(value);
      fields[field] = value;
    }
    fields.xType = spec.key;
    fields.xId = Number(fields[spec.idField]);
    fields.xName = String(fields.name || fields.description || fields.product_description || "").trim();
    try {
      if (creating) {
        await api(`/api/material-types/${spec.key}`, {
          method: "POST",
          body: JSON.stringify({ networkId: state.network.id, fields })
        });
      } else {
        await api(`/api/material-types/${record.id}`, {
          method: "PUT",
          body: JSON.stringify({ fields })
        });
      }
      await refreshBackendSettings();
      closeWindow(form.closest(".float-win"));
      toast("Save Successful");
      openTypeTable(spec.key);
    } catch (error) {
      note(error.message || "The change was not saved.");
    }
  };
}

function ospiCssColor(value) {
  let color = String(value || "#000000").trim();
  if (color[0] !== "#") color = `#${color}`;
  if (/^#[0-9a-fA-F]{3}$/.test(color)) {
    return `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`;
  }
  if (/^#[0-9a-fA-F]{8}$/.test(color)) return color.slice(0, 7);
  return color;
}

function ospiFields(ospstyle) {
  const parts = Array.isArray(ospstyle) ? ospstyle.map((item) => String(item ?? "")) : [];
  const kind = parts[0] === "L" || parts[0] === "PT" ? parts[0] : "P";
  if (kind === "L") {
    const skip = parts.length >= 5 && parts[2] === "";
    return {
      kind,
      fill: "",
      color: parts[1] || "#000000",
      width: skip ? (parts[3] || "2") : (parts[2] || "2"),
      pattern: skip ? (parts[4] || "") : (parts[3] || "")
    };
  }
  return {
    kind,
    fill: parts[1] || "#909090",
    color: parts[2] || "#000000",
    width: parts[3] || "2",
    pattern: parts[4] || ""
  };
}

function ospiSerialize(kind, fields) {
  const pattern = String(fields.pattern || "").replace(/[\[\]]/g, "");
  if (kind === "L") return ["L", fields.color || "#000000", String(fields.width || "2"), pattern];
  if (kind === "PT") return ["PT", fields.color || "#909090", fields.icon || "fas fa-circle"];
  return ["P", fields.fill || "#909090", fields.color || "#000000", String(fields.width || "2"), pattern];
}

function ospiPatternValue(pattern) {
  const raw = String(pattern || "").replace(/[\[\]]/g, "").trim();
  if (!raw || raw === "0") return "[]";
  return `[${raw}]`;
}

function ospiPatternOptionsHtml(kind, selected) {
  const current = ospiPatternValue(selected);
  const options = kind === "L" ? OSPI_PATTERN_OPTIONS.filter((item) => item[0] !== "[0]") : OSPI_PATTERN_OPTIONS;
  const hasCurrent = options.some((item) => item[0] === current);
  return options.map(([value, label]) =>
    `<option value="${escapeHtml(value)}" ${value === current || (!hasCurrent && value === "[]" && !selected) ? "selected" : ""}>${escapeHtml(label).replace(/ /g, "&nbsp;")}</option>`
  ).join("");
}

function closeOspiPalette() {
  document.querySelectorAll(".ospi-palette").forEach((el) => el.remove());
}

function ospiRgbToHsv(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

function ospiHsvToHex(h, s, v) {
  const c = v * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  const hex = (n) => Math.round((n + m) * 255).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function ospiHexToHsv(value) {
  const color = ospiCssColor(value);
  return ospiRgbToHsv(
    parseInt(color.slice(1, 3), 16) || 0,
    parseInt(color.slice(3, 5), 16) || 0,
    parseInt(color.slice(5, 7), 16) || 0
  );
}

function openOspiPalette(anchor, current, onPick) {
  closeOspiPalette();
  const original = ospiCssColor(current);
  let hsv = ospiHexToHsv(original);
  const palette = document.createElement("div");
  palette.className = "ospi-palette sp-container";
  palette.innerHTML = `<div class="sp-palette-container">
      <div class="sp-palette">${OSPI_PALETTE.map((row) =>
        `<div class="sp-palette-row">${row.map((color) =>
          `<span class="sp-thumb-el" data-color="${color}" title="${color}"><span class="sp-thumb-inner" style="background-color:${ospiCssColor(color)}"></span></span>`
        ).join("")}</div>`
      ).join("")}</div>
    </div>
    <div class="sp-picker-container">
      <div class="sp-top">
        <div class="sp-color">
          <div class="sp-sat"><div class="sp-val"><div class="sp-dragger"></div></div></div>
        </div>
        <div class="sp-hue"><div class="sp-slider"></div></div>
      </div>
      <div class="sp-input-container"><input type="text" class="sp-input" maxlength="9"></div>
      <div class="sp-initial">
        <span class="sp-initial-new"></span>
        <span class="sp-initial-old" style="background-color:${original}"></span>
      </div>
      <div class="sp-button-container">
        <a class="sp-cancel" href="#">cancel</a>
        <button type="button" class="sp-choose">choose</button>
      </div>
    </div>`;
  document.body.appendChild(palette);
  const rect = anchor.getBoundingClientRect();
  palette.style.left = `${Math.min(rect.left, window.innerWidth - 380)}px`;
  palette.style.top = `${Math.min(rect.bottom + 4, window.innerHeight - 280)}px`;
  const hex = palette.querySelector(".sp-input");
  const colorBox = palette.querySelector(".sp-color");
  const satBox = palette.querySelector(".sp-sat");
  const hueBox = palette.querySelector(".sp-hue");
  const dragger = palette.querySelector(".sp-dragger");
  const slider = palette.querySelector(".sp-slider");
  const preview = palette.querySelector(".sp-initial-new");
  const storeColor = (value) => `${ospiCssColor(value)}ff`;
  const paint = () => {
    const color = ospiHsvToHex(hsv.h, hsv.s, hsv.v);
    hex.value = color;
    colorBox.style.backgroundColor = ospiHsvToHex(hsv.h, 1, 1);
    dragger.style.left = `${hsv.s * 100}%`;
    dragger.style.top = `${(1 - hsv.v) * 100}%`;
    slider.style.top = `${(hsv.h / 360) * 100}%`;
    preview.style.backgroundColor = color;
    palette.querySelectorAll(".sp-thumb-el").forEach((thumb) => {
      thumb.classList.toggle("sp-thumb-active", ospiCssColor(thumb.dataset.color).toLowerCase() === color.toLowerCase());
    });
  };
  const choose = (value) => {
    onPick(storeColor(value || ospiHsvToHex(hsv.h, hsv.s, hsv.v)));
    closeOspiPalette();
  };
  paint();
  const drag = (target, move) => {
    const run = (event) => {
      event.preventDefault();
      move(event);
      paint();
    };
    const stop = () => {
      document.removeEventListener("mousemove", run);
      document.removeEventListener("mouseup", stop);
    };
    document.addEventListener("mousemove", run);
    document.addEventListener("mouseup", stop);
  };
  satBox.onmousedown = (event) => {
    const move = (ev) => {
      const box = satBox.getBoundingClientRect();
      hsv.s = Math.min(1, Math.max(0, (ev.clientX - box.left) / box.width));
      hsv.v = 1 - Math.min(1, Math.max(0, (ev.clientY - box.top) / box.height));
    };
    move(event);
    paint();
    drag(satBox, move);
  };
  hueBox.onmousedown = (event) => {
    const move = (ev) => {
      const box = hueBox.getBoundingClientRect();
      hsv.h = Math.min(359, Math.max(0, ((ev.clientY - box.top) / box.height) * 360));
    };
    move(event);
    paint();
    drag(hueBox, move);
  };
  palette.querySelectorAll(".sp-thumb-el").forEach((button) => {
    button.onclick = (event) => {
      event.stopPropagation();
      hsv = ospiHexToHsv(button.dataset.color);
      paint();
    };
  });
  hex.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      hsv = ospiHexToHsv(hex.value);
      choose(hex.value);
    }
  };
  hex.onchange = () => {
    hsv = ospiHexToHsv(hex.value);
    paint();
  };
  palette.querySelector(".sp-choose").onclick = () => choose(hex.value);
  palette.querySelector(".sp-cancel").onclick = (event) => {
    event.preventDefault();
    closeOspiPalette();
  };
  const dismiss = (event) => {
    if (palette.contains(event.target) || event.target === anchor) return;
    closeOspiPalette();
    document.removeEventListener("mousedown", dismiss, true);
  };
  document.addEventListener("mousedown", dismiss, true);
}

async function showOspiStyles(typeKey) {
  const canEdit = can("types", "save") || can("types", "edit");
  let win = document.querySelector("main .float-win.ospi-style-win");
  if (!win) {
    openPanel("OSPI Styles", `
      <div class="attr-split ospi-style-split">
        <div class="attr-split-list" id="ospi-style-object-list"></div>
        <div class="attr-split-main">
          <div class="type-table ospi-style-table">
            <div class="type-toolbar">
              <button type="button" id="ospi-style-mode">Using OSPStyle</button>
              ${canEdit ? `<button type="button" id="ospi-style-save" title="Save"><svg viewBox="0 0 512 512" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M256 48a208 208 0 1 1 0 416 208 208 0 1 1 0-416zm0 464A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM363.3 203.3c6.2-6.2 6.2-16.4 0-22.6s-16.4-6.2-22.6 0L224 297.4l-52.7-52.7c-6.2-6.2-16.4-6.2-22.6 0s-6.2 16.4 0 22.6l64 64c6.2 6.2 16.4 6.2 22.6 0l128-128z"/></svg>Save</button>
              <button type="button" id="ospi-style-default">Default</button>` : ""}
              <button type="button" id="ospi-style-cancel" title="Cancel"><svg viewBox="0 0 512 512" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M256 48a208 208 0 1 1 0 416 208 208 0 1 1 0-416zm0 464A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM175 175c-9.4 9.4-9.4 24.6 0 33.9l47 47-47 47c-9.4 9.4-9.4 24.6 0 33.9s24.6 9.4 33.9 0l47-47 47 47c9.4 9.4 24.6 9.4 33.9 0s9.4-24.6 0-33.9l-47-47 47-47c9.4-9.4 9.4-24.6 0-33.9s-24.6-9.4-33.9 0l-47 47-47-47c-9.4-9.4-24.6-9.4-33.9 0z"/></svg>Cancel</button>
            </div>
            <div class="ospi-style-form" id="ospi-style-form"></div>
          </div>
        </div>
      </div>`, true);
    win = $("float-panel");
    win?.classList.add("type-win", "ospi-style-win", "attr-def-win");
  } else {
    bringWindow(win);
  }
  if (!win) return;
  if (!win._ospi) {
    try {
      const loaded = await api("/api/ospi-styles");
      win._ospi = {
        rows: loaded,
        selected: "",
        render: Number(loaded[0]?.render) === 0 ? 0 : 1
      };
    } catch (error) {
      toast(error.message || "OSPI Styles were not found.");
      return;
    }
  }
  const rows = win._ospi.rows;
  const selectedKey = typeKey && rows.some((row) => row.xType === typeKey)
    ? typeKey
    : (win._ospi.selected || rows[0]?.xType || OSPI_STYLE_MENU[0][0]);
  win._ospi.selected = selectedKey;
  const swatch = (field, color, enabled) =>
    `<div class="ospi-swatch form-control style-color" data-field="${field}" ${enabled ? "" : "data-disabled=1"} style="background:${ospiCssColor(color)}" data-color="${escapeHtml(ospiCssColor(color))}" title="${escapeHtml(ospiCssColor(color))}"></div>`;
  const draw = () => {
    const list = win.querySelector("#ospi-style-object-list");
    const form = win.querySelector("#ospi-style-form");
    if (!list || !form) return;
    list.innerHTML = OSPI_STYLE_MENU.map(([key, name]) =>
      `<button type="button" data-ospi-pick="${escapeHtml(key)}" class="${key === win._ospi.selected ? "selected" : ""}">${navIcon(iconForLabel(name) || key)}${escapeHtml(name)}</button>`
    ).join("");
    list.querySelectorAll("[data-ospi-pick]").forEach((button) => {
      button.onclick = () => {
        win._ospi.selected = button.dataset.ospiPick;
        draw();
      };
    });
    const modeBtn = win.querySelector("#ospi-style-mode");
    if (modeBtn) modeBtn.textContent = win._ospi.render === 0 ? "Using MIStyle" : "Using OSPStyle";
    const row = rows.find((item) => item.xType === win._ospi.selected) || rows[0];
    if (!row) {
      form.innerHTML = "";
      return;
    }
    const fields = ospiFields(win._ospi.render === 0 ? (row.mistyle || row.ospstyle) : row.ospstyle);
    const line = fields.kind === "L";
    const typeName = row.name || (OSPI_STYLE_MENU.find(([key]) => key === row.xType) || [, row.xType])[1];
    form.innerHTML = line ? `
      <div class="ospi-style-head">
        <span>Type</span><span>Line Color</span><span>Line Width</span><span>Pattern</span>
      </div>
      <div class="ospi-style-row" data-type="ospstyle" data-type2="L">
        <div class="ospi-style-type">${navIcon(iconForLabel(typeName) || row.xType)} ${escapeHtml(typeName)}</div>
        ${swatch("color", fields.color, canEdit)}
        <input type="number" class="ospi-width" data-field="width" value="${escapeHtml(String(fields.width || "2"))}" ${canEdit ? "" : "disabled"}>
        <select class="ospi-pattern" data-field="pattern" ${canEdit ? "" : "disabled"}>${ospiPatternOptionsHtml("L", fields.pattern)}</select>
      </div>` : `
      <div class="ospi-style-head">
        <span>Type</span><span>Background</span><span>Border</span><span>Thickness</span><span>Pattern</span>
      </div>
      <div class="ospi-style-row" data-type="ospstyle" data-type2="P">
        <div class="ospi-style-type">${navIcon(iconForLabel(typeName) || row.xType)} ${escapeHtml(typeName)}</div>
        ${swatch("fill", fields.fill, canEdit)}
        ${swatch("color", fields.color, canEdit)}
        <input type="number" class="ospi-width" data-field="width" value="${escapeHtml(String(fields.width || "2"))}" ${canEdit ? "" : "disabled"}>
        <select class="ospi-pattern" data-field="pattern" ${canEdit ? "" : "disabled"}>${ospiPatternOptionsHtml("P", fields.pattern)}</select>
      </div>`;
    form.querySelectorAll("input, select").forEach((control) => {
      const apply = () => {
        const current = rows.find((item) => item.xType === win._ospi.selected);
        if (!current) return;
        const next = ospiFields(win._ospi.render === 0 ? (current.mistyle || current.ospstyle) : current.ospstyle);
        if (control.dataset.field === "pattern") {
          next.pattern = String(control.value || "").replace(/[\[\]]/g, "");
          if (next.pattern === "0") next.pattern = "";
        } else {
          next[control.dataset.field] = control.value;
        }
        if (win._ospi.render === 0) current.mistyle = ospiSerialize(next.kind, next);
        else current.ospstyle = ospiSerialize(next.kind, next);
      };
      control.onchange = apply;
      control.oninput = apply;
    });
    form.querySelectorAll(".ospi-swatch").forEach((button) => {
      button.onclick = (event) => {
        event.stopPropagation();
        if (!canEdit || button.dataset.disabled) return;
        const current = rows.find((item) => item.xType === win._ospi.selected);
        if (!current) return;
        openOspiPalette(button, button.dataset.color, (color) => {
          const next = ospiFields(win._ospi.render === 0 ? (current.mistyle || current.ospstyle) : current.ospstyle);
          next[button.dataset.field] = color;
          if (win._ospi.render === 0) current.mistyle = ospiSerialize(next.kind, next);
          else current.ospstyle = ospiSerialize(next.kind, next);
          draw();
        });
      };
    });
  };
  draw();
  if (!win._ospi.bound) {
    win._ospi.bound = true;
    const cancel = win.querySelector("#ospi-style-cancel");
    if (cancel) {
      cancel.onclick = () => {
        closeOspiPalette();
        closePanel();
      };
    }
    const mode = win.querySelector("#ospi-style-mode");
    if (mode) {
      mode.onclick = () => {
        win._ospi.render = win._ospi.render === 0 ? 1 : 0;
        draw();
      };
    }
    const reset = win.querySelector("#ospi-style-default");
    if (reset) {
      reset.onclick = () => {
        const current = win._ospi.rows.find((item) => item.xType === win._ospi.selected);
        if (!current) return;
        if (win._ospi.render === 0) {
          current.mistyle = (OSPI_MI_STYLE_DEFAULTS[current.xType] || OSPI_STYLE_DEFAULTS[current.xType] || current.mistyle).slice();
        } else {
          current.ospstyle = (OSPI_STYLE_DEFAULTS[current.xType] || current.ospstyle).slice();
        }
        draw();
      };
    }
    const save = win.querySelector("#ospi-style-save");
    if (save) {
      save.onclick = async () => {
        try {
          const result = await api("/api/ospi-styles", {
            method: "PUT",
            body: JSON.stringify({ networkId: state.network?.id, render: win._ospi.render, rows: win._ospi.rows })
          });
          if (result.styles) state.styles = result.styles;
          await refreshBackendSettings();
          loadFeatures();
          toast("OSPI Styles saved.");
        } catch (error) {
          toast(error.message || "OSPI Styles were not saved.");
        }
      };
    }
  }
}

function customStylePatternValue(pattern) {
  const raw = String(pattern ?? "").replace(/[\[\]]/g, "").trim();
  if (!raw || raw === "0") return "[]";
  return `[${raw}]`;
}

function customStylePatternOptionsHtml(selected) {
  const current = customStylePatternValue(selected);
  const hasCurrent = OSPI_PATTERN_OPTIONS.some((item) => item[0] === current);
  return OSPI_PATTERN_OPTIONS.map(([value, label]) =>
    `<option value="${escapeHtml(value)}" ${value === current || (!hasCurrent && value === "[]") ? "selected" : ""}>${escapeHtml(label).replace(/ /g, "&nbsp;")}</option>`
  ).join("");
}

function customStyleFieldValue(field) {
  return field === "cable.placement" ? "placement" : String(field || "");
}

async function customStyleValueChoices(win, xType, field) {
  const property = customStyleFieldValue(field);
  if (!property) return { kind: "text", values: [] };
  const spec = MATERIAL_TYPES.find((item) => item.idField === property);
  if (spec) {
    if (!win._cs.types[spec.key]) {
      try {
        win._cs.types[spec.key] = await api(`/api/material-types/${spec.key}`);
      } catch {
        win._cs.types[spec.key] = [];
      }
    }
    return {
      kind: "select",
      values: win._cs.types[spec.key].map((row) => String(row[spec.idField] ?? row.xId ?? row.id))
    };
  }
  if (state.lookups[property]?.length) {
    return { kind: "select", values: state.lookups[property].map((item) => item.value || item.label) };
  }
  const title = (THEME_MENU.find(([key]) => key === xType) || [])[1];
  const editor = (attributeEditors()[title] || []).find((item) => item[0] === property);
  if (editor && Array.isArray(editor[1])) return { kind: "select", values: editor[1] };
  return { kind: "text", values: [] };
}

function customStyleValueHtml(choices, current, canEdit, ord) {
  if (choices.kind === "text") {
    return `<input type="text" class="form-control" data-cs-value name="selectValue${ord}" value="${escapeHtml(current || "")}" ${canEdit ? "" : "disabled"}>`;
  }
  const values = choices.values.map((item) => String(item));
  if (current && !values.includes(String(current))) values.unshift(String(current));
  if (!values.includes("")) values.unshift("");
  return `<select class="form-control object-select" data-cs-value name="selectValue${ord}" ${canEdit ? "" : "disabled"}>${values.map((value) =>
    `<option value="${escapeHtml(value)}" ${value === String(current || "") ? "selected" : ""}>${escapeHtml(value)}</option>`
  ).join("")}</select>`;
}

async function showCustomStyles(typeKey) {
  const canEdit = can("types", "save") || can("types", "edit");
  let win = document.querySelector("main .float-win.custom-style-win");
  if (!win) {
    openPanel("Custom Styles", `
      <div class="attr-split ospi-style-split">
        <div class="attr-split-list" id="custom-style-object-list"></div>
        <div class="attr-split-main">
          <div class="type-table ospi-style-table">
            <div class="type-toolbar">
              ${canEdit ? `<button type="button" id="custom-style-save" title="Save"><svg viewBox="0 0 512 512" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M256 48a208 208 0 1 1 0 416 208 208 0 1 1 0-416zm0 464A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM363.3 203.3c6.2-6.2 6.2-16.4 0-22.6s-16.4-6.2-22.6 0L224 297.4l-52.7-52.7c-6.2-6.2-16.4-6.2-22.6 0s-6.2 16.4 0 22.6l64 64c6.2 6.2 16.4 6.2 22.6 0l128-128z"/></svg>Save</button>
              <button type="button" id="custom-style-cancel" title="Cancel"><svg viewBox="0 0 512 512" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M256 48a208 208 0 1 1 0 416 208 208 0 1 1 0-416zm0 464A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM175 175c-9.4 9.4-9.4 24.6 0 33.9l47 47-47 47c-9.4 9.4-9.4 24.6 0 33.9s24.6 9.4 33.9 0l47-47 47 47c9.4 9.4 24.6 9.4 33.9 0s9.4-24.6 0-33.9l-47-47 47-47c9.4-9.4 9.4-24.6 0-33.9s-24.6-9.4-33.9 0l-47 47-47-47c-9.4-9.4-24.6-9.4-33.9 0z"/></svg>Cancel</button>
              <button type="button" id="custom-style-add">Add new style</button>` : `<button type="button" id="custom-style-cancel" title="Cancel"><svg viewBox="0 0 512 512" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M256 48a208 208 0 1 1 0 416 208 208 0 1 1 0-416zm0 464A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM175 175c-9.4 9.4-9.4 24.6 0 33.9l47 47-47 47c-9.4 9.4-9.4 24.6 0 33.9s24.6 9.4 33.9 0l47-47 47 47c9.4 9.4 24.6 9.4 33.9 0s9.4-24.6 0-33.9l-47-47 47-47c9.4-9.4 9.4-24.6 0-33.9s-24.6-9.4-33.9 0l-47 47-47-47c-9.4-9.4-24.6-9.4-33.9 0z"/></svg>Cancel</button>`}
            </div>
            <div class="custom-style-form" id="custom-style-form"></div>
          </div>
        </div>
      </div>`, true);
    win = $("float-panel");
    win?.classList.add("type-win", "custom-style-win", "attr-def-win");
  } else {
    bringWindow(win);
  }
  if (!win) return;
  if (!win._cs) win._cs = { cache: {}, types: {}, selected: "", active: -1 };
  const swatch = (name, color, enabled) =>
    `<div class="ospi-swatch form-control style-color" data-cs-${name} data-color="${escapeHtml(ospiCssColor(color))}" style="background:${ospiCssColor(color)}" title="${escapeHtml(ospiCssColor(color))}" ${enabled ? "" : "data-disabled=1"}></div>`;
  const readRows = () => {
    const payload = win._cs.cache[win._cs.selected];
    if (!payload) return;
    payload.rows = [...win.querySelectorAll(".custom-style-row")].map((row, index) => {
      const kind = row.dataset.type2 === "L" ? "L" : "P";
      const patternVal = customStylePatternValue(row.querySelector("[data-cs-pattern]")?.value).replace(/[\[\]]/g, "");
      const fill = row.querySelector("[data-cs-fill]")?.dataset.color || "";
      const color = row.querySelector("[data-cs-color]")?.dataset.color || "";
      const width = String(row.querySelector("[data-cs-width]")?.value || "2");
      return {
        ord: index,
        field: customStyleFieldValue(row.querySelector("[data-cs-field]")?.value),
        value: String(row.querySelector("[data-cs-value]")?.value || ""),
        ospstyle: kind === "L" ? ["L", color, width, patternVal] : ["P", fill, color, width, patternVal],
        customobjid: Number(row.dataset.customobjid ?? -1),
        customobjdefid: Number(row.dataset.customobjdefid ?? -1)
      };
    });
  };
  const draw = async () => {
    const payload = win._cs.cache[win._cs.selected];
    const list = win.querySelector("#custom-style-object-list");
    const form = win.querySelector("#custom-style-form");
    if (!list || !form || !payload) return;
    list.innerHTML = THEME_MENU.map(([key, name]) =>
      `<button type="button" data-cs-pick="${escapeHtml(key)}" class="${key === win._cs.selected ? "selected" : ""}">${navIcon(iconForLabel(name) || key)}${escapeHtml(name)}</button>`
    ).join("");
    list.querySelectorAll("[data-cs-pick]").forEach((button) => {
      button.onclick = () => showCustomStyles(button.dataset.csPick);
    });
    const kind = payload.kind === "L" ? "L" : "P";
    const fields = Array.isArray(payload.fields) ? payload.fields.slice() : [];
    if (kind === "L" && payload.xType === "cab" && !fields.some((item) => item.property === "cable.placement" || item.property === "placement")) {
      fields.unshift({ property: "cable.placement", caption: "placement" });
    }
    const head = kind === "L"
      ? `<div class="custom-style-head cs-l"><span>Field</span><span>Value</span><span>Line Color</span><span>Line Width</span><span>Pattern</span><span>Remove</span></div>`
      : `<div class="custom-style-head cs-p"><span>Field</span><span>Value</span><span>Background</span><span>Border</span><span>Width</span><span>Pattern</span><span>Remove</span></div>`;
    const rowsHtml = [];
    for (const [index, row] of (payload.rows || []).entries()) {
      const style = ospiFields(row.ospstyle && row.ospstyle.length ? row.ospstyle : payload.defaultStyle);
      const selectedField = row.field === "placement" && fields.some((item) => item.property === "cable.placement")
        ? "cable.placement"
        : (row.field || "");
      if (selectedField && !fields.some((item) => item.property === selectedField)) {
        fields.unshift({ property: selectedField, caption: selectedField });
      }
      const fieldOptions = [`<option value=""></option>`].concat(fields.map((item) =>
        `<option value="${escapeHtml(item.property)}" ${item.property === selectedField ? "selected" : ""}>${escapeHtml(item.caption || item.property)}</option>`
      ));
      const choices = await customStyleValueChoices(win, payload.xType, selectedField);
      rowsHtml.push(`<div class="custom-style-row${win._cs.active === index ? " selected" : ""}" data-type="ospstyle" data-type2="${kind}" data-ord="${index}" data-customobjid="${Number(row.customobjid ?? -1)}" data-customobjdefid="${Number(row.customobjdefid ?? -1)}">
        <select class="form-control object-select" data-cs-field name="selectField${index}" ${canEdit ? "" : "disabled"}>${fieldOptions.join("")}</select>
        <div class="custom-style-value" name="valueDiv${index}">${customStyleValueHtml(choices, row.value, canEdit, index)}</div>
        ${kind === "L" ? swatch("color", style.color, canEdit) : `${swatch("fill", style.fill, canEdit)}${swatch("color", style.color, canEdit)}`}
        <input type="number" class="ospi-width" data-cs-width name="widthInput" value="${escapeHtml(String(style.width || "2"))}" ${canEdit ? "" : "disabled"}>
        <select class="ospi-pattern mono-font" data-cs-pattern name="pattern${index}" ${canEdit ? "" : "disabled"}>${customStylePatternOptionsHtml(style.pattern)}</select>
        <button type="button" class="custom-style-remove" name="btnRemoveItem" title="Remove from list" ${canEdit ? "" : "disabled"}>x</button>
      </div>`);
    }
    form.innerHTML = head + (rowsHtml.join("") || `<p class="muted">No custom styles.</p>`);
    form.querySelectorAll(".custom-style-row").forEach((row, index) => {
      const select = row.querySelector("[data-cs-pattern]");
      const dataRow = (payload.rows || [])[index];
      const style = ospiFields(dataRow?.ospstyle && dataRow.ospstyle.length ? dataRow.ospstyle : payload.defaultStyle);
      if (!select) return;
      const current = customStylePatternValue(style.pattern);
      let match = [...select.options].findIndex((option) => option.value === current);
      if (match < 0) match = [...select.options].findIndex((option) => option.value === "[]");
      if (match >= 0) select.selectedIndex = match;
    });
    form.querySelectorAll(".custom-style-row").forEach((row) => {
      row.onclick = (event) => {
        if (event.target.closest("button, select, input, .ospi-swatch")) return;
        win._cs.active = Number(row.dataset.ord);
        form.querySelectorAll(".custom-style-row").forEach((item) => item.classList.toggle("selected", item === row));
      };
      const fieldSelect = row.querySelector("[data-cs-field]");
      if (fieldSelect) {
        fieldSelect.onchange = async () => {
          const index = Number(row.dataset.ord);
          const currentPayload = win._cs.cache[win._cs.selected];
          if (!currentPayload?.rows[index]) return;
          currentPayload.rows[index].field = customStyleFieldValue(fieldSelect.value);
          currentPayload.rows[index].value = "";
          const cell = row.querySelector(".custom-style-value");
          if (!cell) return;
          const choices = await customStyleValueChoices(win, currentPayload.xType, fieldSelect.value);
          cell.innerHTML = customStyleValueHtml(choices, "", canEdit, index);
          const valueControl = cell.querySelector("[data-cs-value]");
          if (valueControl) {
            valueControl.onchange = readRows;
            valueControl.oninput = readRows;
          }
        };
      }
      row.querySelectorAll("[data-cs-value], [data-cs-width], [data-cs-pattern]").forEach((control) => {
        control.onchange = readRows;
        control.oninput = readRows;
      });
      row.querySelector(".custom-style-remove").onclick = (event) => {
        event.stopPropagation();
        if (!canEdit) return;
        readRows();
        const index = Number(row.dataset.ord);
        payload.rows.splice(index, 1);
        win._cs.active = -1;
        draw();
      };
    });
    form.querySelectorAll(".ospi-swatch").forEach((button) => {
      button.onclick = (event) => {
        event.stopPropagation();
        if (!canEdit || button.dataset.disabled) return;
        openOspiPalette(button, button.dataset.color, (color) => {
          button.dataset.color = ospiCssColor(color);
          button.style.background = ospiCssColor(color);
          button.title = ospiCssColor(color);
          readRows();
        });
      };
    });
  };
  const loadType = async (xType) => {
    if (win._cs.selected && win._cs.cache[win._cs.selected]) readRows();
    if (!win._cs.cache[xType]) {
      try {
        win._cs.cache[xType] = await api(`/api/custom-styles/${encodeURIComponent(xType)}`);
      } catch (error) {
        toast(error.message || "Custom styles were not found.");
        return;
      }
    }
    win._cs.selected = xType;
    win._cs.active = -1;
    await draw();
  };
  const selectedKey = typeKey && THEME_MENU.some(([key]) => key === typeKey)
    ? typeKey
    : (win._cs.selected || THEME_MENU[0][0]);
  await loadType(selectedKey);
  if (!win._cs.bound) {
    win._cs.bound = true;
    const cancel = win.querySelector("#custom-style-cancel");
    if (cancel) {
      cancel.onclick = () => {
        closeOspiPalette();
        closePanel();
      };
    }
    const add = win.querySelector("#custom-style-add");
    if (add) {
      add.onclick = () => {
        const payload = win._cs.cache[win._cs.selected];
        if (!payload || !canEdit) return;
        readRows();
        payload.rows.push({
          field: "",
          value: "",
          ospstyle: (payload.defaultStyle || []).slice(),
          customobjid: -1,
          customobjdefid: -1
        });
        win._cs.active = payload.rows.length - 1;
        draw();
      };
    }
    const save = win.querySelector("#custom-style-save");
    if (save) {
      save.onclick = async () => {
        readRows();
        const selected = win._cs.selected;
        const payload = win._cs.cache[selected];
        if (!payload) return;
        try {
          for (const xType of Object.keys(win._cs.cache)) {
            const item = win._cs.cache[xType];
            const result = await api(`/api/custom-styles/${encodeURIComponent(xType)}`, {
              method: "PUT",
              body: JSON.stringify({ networkId: state.network?.id, rows: item.rows || [] })
            });
            win._cs.cache[xType] = {
              ...item,
              ...result,
              rows: Array.isArray(result.rows) ? result.rows : item.rows
            };
          }
          await refreshBackendSettings();
          toast("Custom Styles saved.");
          await draw();
        } catch (error) {
          toast(error.message || "Custom styles were not saved.");
        }
      };
    }
  }
}

function showTheme(xType) {
  const style = state.styles[xType] || {};
  const current = (state.settings.themes && state.settings.themes[xType]) || {};
  const title = (THEME_MENU.find(([key]) => key === xType) || [, label(xType)])[1];
  openPanel(`${title} Themes`, `
    <form id="theme-form">
      <div class="form-row"><label>Theme</label>
        <select name="name">
          <option value="">&lt;no theme&gt;</option>
          <option value="Theme 0" ${current.name === "Theme 0" ? "selected" : ""}>Theme 0</option>
        </select>
      </div>
      <label class="check"><input type="checkbox" name="enabled" ${current.enabled ? "checked" : ""}> Use this theme on the map</label>
      ${row("Stroke", "stroke", current.stroke || style.stroke || "#000000", true, "color")}
      ${style.fill || current.fill ? row("Fill", "fill", current.fill || style.fill || "#E0E0E0", true, "color") : ""}
      ${can("themes", "save") ? `<div class="panel-actions"><button class="primary" type="submit">Set active theme</button></div>` : `<p class="muted">Saving themes is turned off for your account.</p>`}
    </form>`);
  const themeForm = $("panel-body").querySelector("form");
  if (!can("themes", "save")) {
    themeForm.querySelectorAll("input, select").forEach((field) => { field.disabled = true; });
    themeForm.onsubmit = (event) => event.preventDefault();
    return;
  }
  themeForm.onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    state.settings.themes = state.settings.themes || {};
    state.settings.themes[xType] = {
      name: form.get("name") || "",
      enabled: form.get("enabled") === "on",
      stroke: form.get("stroke"),
      fill: form.get("fill") || undefined
    };
    await api("/api/settings", { method: "PUT", body: JSON.stringify({ themes: state.settings.themes }) });
    loadFeatures();
    closePanel();
  };
}

function layerColor(xType) {
  if (xType === "sp") return "#FFFF00";
  const style = state.styles[xType] || {};
  return style.fill || style.stroke || "#6fbe44";
}

function layerCount(xType) {
  return (state.counts || []).filter((row) => row.x_type === xType).reduce((sum, row) => sum + Number(row.count || 0), 0);
}

function renderLegend() {
  const box = $("layer-legend");
  if (!box) return;
  const keys = Object.keys(state.visible);
  box.innerHTML = keys.map((key) => `
    <label class="${state.visible[key] ? "" : "off"}" title="${escapeHtml(label(key))}">
      <input type="checkbox" data-layer="${key}" ${state.visible[key] ? "checked" : ""}>
      ${navIcon(key)}
      <span>${escapeHtml(label(key))}</span>
      <em>${layerCount(key) || ""}</em>
    </label>`).join("");
  box.querySelectorAll("input").forEach((input) => {
    input.onchange = () => {
      state.visible[input.dataset.layer] = input.checked;
      renderLegend();
      loadFeatures();
    };
  });
}

async function showAttributes(typeName) {
  const columns = [
    ["fieldname", "Fieldname", "text", true],
    ["caption", "Caption", "text", false],
    ["fieldorder", "Field Order", "number", false],
    ["defaultvalue", "Default Value", "text", false],
    ["required", "Required", "check", false],
    ["highlight", "Highlight", "check", false],
    ["visible", "Visible", "check", false],
    ["pattern", "Pattern", "text", false],
    ["patternmessage", "Pattern Message", "text", false],
    ["customdropdown", "Custom Dropdown", "check", false]
  ];
  const read = (row, field) => row[field] == null ? "" : String(row[field]);
  const selectedName = ATTRIBUTE_MENU.includes(typeName) ? typeName : (ATTRIBUTE_MENU[0] || typeName);
  let win = document.querySelector("main .float-win.attr-def-win");
  if (!win) {
    openPanel("TABLE ATTRIBUTES", `
      <div class="attr-split">
        <div class="attr-split-list" id="attr-object-list">
          ${ATTRIBUTE_MENU.map((name) => `<button type="button" data-attr-pick="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join("")}
        </div>
        <div class="attr-split-main">
          <div class="type-table attr-def-table">
            <div class="type-toolbar attr-toolbar">
              ${can("attributes", "save") || can("attributes", "edit") ? `<button type="button" id="attr-save" class="attr-tb-icon" title="Save" aria-label="Save"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7l-4-4zm-5 16a3 3 0 1 1 0-6 3 3 0 0 1 0 6zM6 5h9v4H6V5z"/></svg></button>
              <button type="button" id="attr-reset" class="attr-tb-icon" title="Reset" aria-label="Reset"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M12 6V3L8 7l4 4V8c2.8 0 5 2.2 5 5a5 5 0 0 1-8.9 3.1L6.7 17.5A7 7 0 0 0 19 13c0-3.9-3.1-7-7-7z"/></svg></button>
              <button type="button" id="attr-update" class="attr-tb-icon" title="Update" aria-label="Update"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M17.6 6.4A8 8 0 1 0 19.5 13h-2.1A6 6 0 1 1 12 6c1.5 0 2.9.6 4 1.5L13 10h8V2l-3.4 4.4z"/></svg></button>` : ""}
            </div>
            <div class="type-grid-wrap">
              <table class="type-grid attr-def-grid">
                <thead><tr>${columns.map(([, caption]) => `<th>${escapeHtml(caption)}</th>`).join("")}</tr></thead>
                <tbody class="type-grid-body"></tbody>
              </table>
            </div>
          </div>
        </div>
      </div>`, true);
    win = $("float-panel");
    win?.classList.add("type-win", "attr-def-win");
  } else {
    bringWindow(win);
  }
  if (!win) return;
  win._attr = win._attr || { name: "", xType: "", rows: [], saved: [], selected: null };
  const copyRows = (rows) => JSON.parse(JSON.stringify(rows || []));
  const selectedRow = () => {
    const index = win._attr.selected;
    return Number.isFinite(index) ? win._attr.rows[index] : null;
  };
  const highlight = () => {
    const body = win.querySelector(".type-grid-body");
    if (!body) return;
    body.querySelectorAll("tr[data-row]").forEach((tr) => {
      tr.classList.toggle("selected", Number(tr.dataset.row) === win._attr.selected);
    });
  };
  const draw = () => {
    const rows = win._attr.rows || [];
    const body = win.querySelector(".type-grid-body");
    if (!body) return;
    body.innerHTML = rows.map((row, index) => `<tr data-row="${index}">${columns.map(([field, , kind, locked]) => {
      const value = read(row, field);
      if (kind === "check") {
        return `<td class="attr-check-cell"><input type="checkbox" data-field="${escapeHtml(field)}" ${row[field] ? "checked" : ""} ${locked ? "disabled" : ""}></td>`;
      }
      return `<td><input type="${kind === "number" ? "number" : "text"}" data-field="${escapeHtml(field)}" value="${escapeHtml(value)}" ${locked ? "readonly" : ""}></td>`;
    }).join("")}</tr>`).join("") || `<tr><td colspan="${columns.length}">No records.</td></tr>`;
    body.querySelectorAll("tr[data-row]").forEach((tr) => {
      tr.onclick = () => {
        win._attr.selected = Number(tr.dataset.row);
        highlight();
      };
    });
    body.querySelectorAll("input").forEach((control) => {
      const apply = () => {
        const tr = control.closest("tr");
        const index = Number(tr?.dataset.row);
        if (!Number.isFinite(index) || !win._attr.rows[index]) return;
        win._attr.selected = index;
        if (control.type === "checkbox") win._attr.rows[index][control.dataset.field] = control.checked;
        else if (control.type === "number") win._attr.rows[index][control.dataset.field] = control.value === "" ? null : Number(control.value);
        else win._attr.rows[index][control.dataset.field] = control.value;
        highlight();
      };
      control.onchange = apply;
      control.oninput = apply;
    });
    highlight();
  };
  win.querySelector("#attr-object-list")?.querySelectorAll("[data-attr-pick]").forEach((btn) => {
    btn.classList.toggle("selected", btn.dataset.attrPick === selectedName);
    btn.onclick = () => {
      if (btn.dataset.attrPick !== win._attr.name) showAttributes(btn.dataset.attrPick);
    };
  });
  const save = win.querySelector("#attr-save");
  if (save) save.onclick = async () => {
    const index = win._attr.selected;
    const row = selectedRow();
    if (!row) {
      toast("Select a row.");
      return;
    }
    try {
      const saved = copyRows(win._attr.saved.length ? win._attr.saved : win._attr.rows);
      saved[index] = copyRows([row])[0];
      await api(`/api/table-attributes/${win._attr.xType}`, {
        method: "PUT",
        body: JSON.stringify({ networkId: state.network?.id, rows: saved })
      });
      win._attr.saved = saved;
      await refreshBackendSettings();
      toast("Save Successful");
    } catch (error) {
      toast(error.message || "The table attributes were not saved.");
    }
  };
  const reset = win.querySelector("#attr-reset");
  if (reset) reset.onclick = async () => {
    const row = selectedRow();
    if (!row) {
      toast("Select a row.");
      return;
    }
    const fieldname = String(row.fieldname || row.name || "");
    try {
      win._attr.rows = await api(`/api/table-attributes/${win._attr.xType}/reset`, {
        method: "POST",
        body: JSON.stringify({ fieldname })
      });
      win._attr.saved = copyRows(win._attr.rows);
      const next = (win._attr.rows || []).findIndex((item) => String(item.fieldname || item.name || "") === fieldname);
      win._attr.selected = next >= 0 ? next : null;
      draw();
      await refreshBackendSettings();
      toast("Table attributes were reset.");
    } catch (error) {
      toast(error.message || "The table attributes were not reset.");
    }
  };
  const update = win.querySelector("#attr-update");
  if (update) update.onclick = async () => {
    const keep = selectedRow() ? String(selectedRow().fieldname || selectedRow().name || "") : "";
    try {
      win._attr.rows = await api(`/api/table-attributes/${win._attr.xType}`);
      win._attr.saved = copyRows(win._attr.rows);
      if (keep) {
        const next = (win._attr.rows || []).findIndex((item) => String(item.fieldname || item.name || "") === keep);
        win._attr.selected = next >= 0 ? next : null;
      }
      draw();
      await refreshBackendSettings();
    } catch (error) {
      toast(error.message || "Table attributes were not updated.");
    }
  };
  const xType = TABLE_ATTRIBUTE_TYPES[selectedName] || selectedName;
  if (win._attr.name !== selectedName) win._attr.selected = null;
  win._attr.name = selectedName;
  win._attr.xType = xType;
  try {
    win._attr.rows = await api(`/api/table-attributes/${xType}`);
    win._attr.saved = copyRows(win._attr.rows);
  } catch (error) {
    win._attr.rows = [];
    win._attr.saved = [];
    toast(error.message || "Table attributes were not found.");
  }
  draw();
}

function showLayers() {
  const keys = Object.keys(state.visible);
  openPanel("Layer Control", `
    <form id="layer-form" class="layer-form">
      ${keys.map((key) => `<label class="check layer-row">
        <input type="checkbox" name="${key}" ${state.visible[key] ? "checked" : ""}>
        <i class="swatch" style="background:${escapeHtml(layerColor(key))}"></i>
        <span>${escapeHtml(LAYER_TITLES[key] || label(key))}</span>
        <em class="muted">${layerCount(key)}</em>
      </label>`).join("")}
      <div class="panel-actions">
        <button class="primary" type="submit">Update</button>
        <button type="button" id="layer-refresh">Refresh Map Layers</button>
        <button type="button" id="layer-clear">Clear Map Layers</button>
      </div>
    </form>`);
  const layerForm = $("panel-body").querySelector("form");
  layerForm.querySelector("#layer-refresh").onclick = () => { closePanel(); loadFeatures(); };
  layerForm.querySelector("#layer-clear").onclick = () => {
    for (const key of keys) state.visible[key] = false;
    renderLegend();
    closePanel();
    loadFeatures();
  };
  layerForm.onsubmit = (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    for (const key of keys) state.visible[key] = form.get(key) === "on";
    renderLegend();
    closePanel();
    loadFeatures();
  };
}

async function showBookmarks() {
  const bookmarks = await api(`/api/bookmarks?networkId=${state.network.id}`);
  openPanel("Bookmarks", `
    <table class="attr-table">
      <tbody>
        ${bookmarks.map((item) => `<tr>
          <td><button type="button" data-go="${item.id}">${escapeHtml(item.name)}</button></td>
          <td>${can("maptools", "delete") ? `<button type="button" data-drop-bookmark="${item.id}">Delete Bookmark</button>` : ""}</td>
          <td>${can("maptools", "create") ? `<button type="button" data-move-bookmark="${item.id}">Update Bookmark to this location</button>` : ""}</td>
        </tr>`).join("") || `<tr><td>No bookmarks yet.</td></tr>`}
      </tbody>
    </table>
    ${can("maptools", "create") ? `<form id="bookmark-form">${row("Name", "name", "", true)}<div class="panel-actions"><button class="primary" type="submit">Add Bookmark at this Location</button></div></form>` : ""}`);
  $("panel-body").querySelectorAll("[data-go]").forEach((button) => {
    button.onclick = () => {
      const item = bookmarks.find((bookmark) => bookmark.id === Number(button.dataset.go));
      state.map.setCenter({ lat: item.lat, lng: item.lng });
      state.map.setZoom(item.zoom);
    };
  });
  const bookmarkForm = $("panel-body").querySelector("form");
  if (bookmarkForm) bookmarkForm.onsubmit = async (event) => {
    event.preventDefault();
    const center = state.map.getCenter();
    await api("/api/bookmarks", {
      method: "POST",
      body: JSON.stringify({ networkId: state.network.id, name: new FormData(event.target).get("name"), lat: center.lat(), lng: center.lng(), zoom: state.map.getZoom() })
    });
    showBookmarks();
  };
  $("panel-body").querySelectorAll("[data-drop-bookmark]").forEach((button) => {
    button.onclick = async () => {
      await api(`/api/bookmarks/${button.dataset.dropBookmark}`, { method: "DELETE" });
      showBookmarks();
    };
  });
  $("panel-body").querySelectorAll("[data-move-bookmark]").forEach((button) => {
    button.onclick = async () => {
      const item = bookmarks.find((bookmark) => bookmark.id === Number(button.dataset.moveBookmark));
      const center = state.map.getCenter();
      await api(`/api/bookmarks/${item.id}`, { method: "DELETE" });
      await api("/api/bookmarks", {
        method: "POST",
        body: JSON.stringify({ networkId: state.network.id, name: item.name, lat: center.lat(), lng: center.lng(), zoom: state.map.getZoom() })
      });
      showBookmarks();
    };
  });
}

function showOverlays() {
  openPanel("Map Overlays", `
    <div class="panel-actions">
      <button type="button" id="ov-refresh">Refresh overlays</button>
      <button type="button" id="ov-clear">Clear all overlays</button>
    </div>
    <table class="attr-table">
      <thead><tr><th>Name</th><th>Zoom</th><th>Clear</th></tr></thead>
      <tbody><tr><td colspan="3">No overlays.</td></tr></tbody>
    </table>`);
  const overlay = $("panel-body");
  overlay.querySelector("#ov-refresh").onclick = () => showOverlays();
  overlay.querySelector("#ov-clear").onclick = () => showOverlays();
}

function showGeocode() {
  openPanel("Geocode Address", `<form id="geo-form">${row("Address", "address", "", true)}<div class="panel-actions"><button class="primary" type="submit">Find</button></div><p id="geo-error" class="error"></p></form>`);
  $("geo-form").onsubmit = (event) => {
    event.preventDefault();
    const address = new FormData(event.target).get("address");
    const geocoder = new google.maps.Geocoder();
    geocoder.geocode({ address }, (results, status) => {
      if (status !== "OK" || !results[0]) { $("geo-error").textContent = "Address was not found"; return; }
      state.map.fitBounds(results[0].geometry.viewport || results[0].geometry.bounds);
      closePanel();
    });
  };
}

function geocodePoint(latLng) {
  if (!latLng) return;
  const geocoder = new google.maps.Geocoder();
  geocoder.geocode({ location: latLng }, (results, status) => {
    openPanel("Location", `<p>${status === "OK" && results[0] ? escapeHtml(results[0].formatted_address) : "No address found"}</p><p class="muted">${latLng.lat().toFixed(6)}, ${latLng.lng().toFixed(6)}</p>`);
  });
}

async function showAlarms() {
  const alarms = await api(`/api/alarms?networkId=${state.network.id}`);
  const stamp = (value) => value ? new Date(value).toLocaleString() : "";
  openPanel("Alarm Viewer", `
    <div class="panel-actions">
      <button type="button" id="alarm-refresh">Refresh</button>
      <button type="button" id="alarm-all">Show All Alarms</button>
      <button type="button" id="alarm-csv">Save as CSV</button>
    </div>
    <table class="attr-table">
      <thead><tr><th>Alarm DTS</th><th>New</th><th>Severity</th><th>State</th><th>Event</th><th>Event DTS</th><th>Route</th><th>Fault Type</th><th>Fault Distance</th><th>Units</th><th>Fault Point</th><th>Comments</th></tr></thead>
      <tbody>
        ${alarms.map((alarm) => `<tr>
          <td>${escapeHtml(stamp(alarm.created_at))}</td><td></td>
          <td>${escapeHtml(alarm.severity || "")}</td><td>${escapeHtml(alarm.status || "")}</td>
          <td>${escapeHtml(alarm.message || "")}</td><td>${escapeHtml(stamp(alarm.event_at || alarm.created_at))}</td>
          <td>${escapeHtml(alarm.feature_name || "")}</td><td></td><td></td><td></td><td></td><td></td>
        </tr>`).join("") || `<tr><td colspan="12">No alarms.</td></tr>`}
      </tbody>
    </table>
    ${can("alarms", "create") ? `<form id="alarm-form">
      ${row("Message", "message", "", true)}
      <div class="form-row"><label>Severity</label><select name="severity"><option>warning</option><option>critical</option><option>info</option></select></div>
      <div class="panel-actions"><button class="primary" type="submit">Add alarm</button></div>
    </form>` : ""}`);
  const alarmBox = $("panel-body");
  alarmBox.querySelector("#alarm-refresh").onclick = () => showAlarms();
  alarmBox.querySelector("#alarm-all").onclick = () => showAlarms();
  alarmBox.querySelector("#alarm-csv").onclick = () => downloadCsv("alarms.csv", ["Alarm DTS", "Severity", "State", "Event", "Route"], alarms.map((alarm) => [stamp(alarm.created_at), alarm.severity, alarm.status, alarm.message, alarm.feature_name]));
  const alarmForm = $("panel-body").querySelector("#alarm-form");
  if (alarmForm) alarmForm.onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    await api("/api/alarms", { method: "POST", body: JSON.stringify({ networkId: state.network.id, message: form.get("message"), severity: form.get("severity") }) });
    showAlarms();
  };
}

async function showNotes() {
  const notes = await api(`/api/notes?networkId=${state.network.id}`);
  openPanel("Field Notes", `
    <div class="panel-actions">
      <button type="button" id="note-refresh">Refresh</button>
      <button type="button" id="note-csv">Save as CSV</button>
      <button type="button" id="note-kmz">Save as KMZ</button>
    </div>
    <label class="check"><input type="checkbox" id="note-completed"> Show completed</label>
    <label class="check"><input type="checkbox" id="note-view"> Filter by map view</label>
    <label class="check"><input type="checkbox" id="note-move"> Refresh on map move</label>
    <label class="check"><input type="checkbox" id="note-map"> Show completed on map</label>
    <table class="attr-table">
      <thead><tr><th>Completed</th><th>Id</th><th>Remarks</th><th>Files</th><th>Type</th></tr></thead>
      <tbody>
        ${notes.map((note) => `<tr>
          <td>${escapeHtml(note.status || "")}</td>
          <td>${escapeHtml(note.id)}</td>
          <td>${escapeHtml(note.body || note.title || "")}</td>
          <td></td>
          <td>${escapeHtml(note.feature_name || "")}</td>
        </tr>`).join("") || `<tr><td colspan="5">No field notes.</td></tr>`}
      </tbody>
    </table>`);
  const noteBox = $("panel-body");
  noteBox.querySelector("#note-refresh").onclick = () => showNotes();
  noteBox.querySelector("#note-csv").onclick = () => downloadCsv("field-notes.csv", ["Completed", "Id", "Remarks", "Files", "Type"], notes.map((note) => [note.status, note.id, note.body || note.title, "", note.feature_name]));
  noteBox.querySelector("#note-kmz").onclick = () => {
    const marks = notes.map((note) => `<Placemark><name>${escapeHtml(note.title || note.id)}</name><description>${escapeHtml(note.body || "")}</description></Placemark>`).join("");
    downloadText("field-notes.kml", `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${marks}</Document></kml>`, "application/vnd.google-earth.kml+xml");
  };
}

function downloadCsv(name, headers, rows) {
  const lines = [headers, ...rows].map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","));
  downloadText(name, lines.join("\n"), "text/csv");
}

async function showLog() {
  showPageUrl("/log");
  const rows = await api("/api/log");
  const html = rows.map((row) => `<div class="list-card">${escapeHtml(new Date(row.created_at).toLocaleString())} ${escapeHtml(row.username || "")} ${escapeHtml(row.action)} ${escapeHtml(typeof row.detail === "string" ? row.detail : JSON.stringify(row.detail || ""))}</div>`).join("") || `<p class="muted">No log entries.</p>`;
  const existing = [...document.querySelectorAll("main .float-win")].find((win) => win.querySelector("h2")?.textContent === "Log");
  if (existing) {
    existing.classList.remove("minimized");
    bringWindow(existing);
    $("panel-body").innerHTML = html;
    syncWindowDock();
    return;
  }
  openPanel("Log", html);
}

const REPORT_TYPE_ORDER = [
  "access_point", "building", "cable", "ductbank", "splice point", "term. point",
  "slack", "pole", "pole_line", "doc", "route"
];

function niceMax(value) {
  if (!value || value <= 0) return 10;
  const exp = 10 ** Math.floor(Math.log10(value));
  const n = value / exp;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return nice * exp;
}

function formatTick(value) {
  if (value >= 1000) {
    const k = value / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return String(Math.round(value));
}

async function showUsers() {
  if (!isAdmin()) return;
  setViewMode("users");
  closePanel();
  const data = await api("/api/users");
  state.roleDefaults = data.defaults;
  state.accessMeta = data;
  paintUsers(null);
}

function paintUsers(editing) {
  const data = state.accessMeta;
  const draft = editing || blankUser();
  const showForm = Boolean(editing);
  const host = $("users-view");
  host.innerHTML = `
    <div class="users-layout${showForm ? "" : " users-list-only"}">
      <section class="users-card">
        <header class="users-head"><h2>Users</h2>${can("users", "create") ? `<button type="button" class="primary" id="user-add">Add user</button>` : ""}</header>
        <table class="users-table">
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${data.users.map((user) => `<tr>
              <td class="user-person">${escapeHtml(user.displayName)}<div class="muted">${escapeHtml(user.email || "")}</div></td>
              <td class="user-login">${escapeHtml(user.username)}</td>
              <td>${escapeHtml(user.roleLabel)}</td>
              <td><span class="user-status ${user.active ? "" : "off"}">${user.active ? "Active" : "Inactive"}</span></td>
              <td class="user-actions">
                ${can("users", "edit") ? `<button type="button" data-edit="${user.id}">Edit</button>` : ""}
                ${can("users", "delete") ? `<button type="button" data-drop="${user.id}">Delete</button>` : ""}
              </td>
            </tr>`).join("")}
          </tbody>
        </table>
      </section>
      ${showForm ? `<section class="users-card">
        <header class="users-head"><h2>${draft.id ? "Edit user" : "Add user"}</h2><button type="button" id="user-form-close" class="user-form-close" title="Close" aria-label="Close">×</button></header>
        ${userForm(draft)}
        <div id="role-popup" class="role-popup" hidden>
          <div class="role-popup-card">
            <h3 id="role-popup-title">Add role</h3>
            <label for="role-popup-name">Role name</label>
            <input id="role-popup-name" autocomplete="off">
            <p id="role-popup-error" class="error"></p>
            <div class="panel-actions">
              <button type="button" id="role-popup-cancel">Cancel</button>
              <button type="button" class="primary" id="role-popup-save">Save</button>
            </div>
          </div>
        </div>
      </section>` : ""}
    </div>`;
  host.querySelector("#user-add")?.addEventListener("click", () => paintUsers(blankUser()));
  host.querySelector("#user-form-close")?.addEventListener("click", () => paintUsers(null));
  host.querySelectorAll("[data-edit]").forEach((button) => {
    button.onclick = () => paintUsers({ ...data.users.find((user) => user.id === Number(button.dataset.edit)) });
  });
  host.querySelectorAll("[data-drop]").forEach((button) => {
    button.onclick = async () => {
      const user = data.users.find((item) => item.id === Number(button.dataset.drop));
      if (!user || !confirm(`Delete ${user.username}?`)) return;
      try {
        await api(`/api/users/${user.id}`, { method: "DELETE" });
        await showUsers();
      } catch (err) {
        alert(err.message);
      }
    };
  });
  const form = host.querySelector("#user-form");
  if (!form) return;
  form.querySelector("#user-role").onchange = () => applyRoleDefaults(form);
  const popup = host.querySelector("#role-popup");
  const openRolePopup = (editing) => {
    const select = form.querySelector("#user-role");
    const current = state.accessMeta.roles.find((role) => role.id === select.value);
    popup.dataset.id = editing ? select.value : "";
    host.querySelector("#role-popup-title").textContent = editing ? "Edit role" : "Add role";
    host.querySelector("#role-popup-name").value = editing && current ? current.label : "";
    host.querySelector("#role-popup-error").textContent = "";
    popup.hidden = false;
    host.querySelector("#role-popup-name").focus();
  };
  form.querySelector("#role-add")?.addEventListener("click", () => openRolePopup(false));
  form.querySelector("#role-edit")?.addEventListener("click", () => openRolePopup(true));
  host.querySelector("#role-popup-cancel").onclick = () => { popup.hidden = true; };
  popup.addEventListener("click", (event) => { if (event.target === popup) popup.hidden = true; });
  host.querySelector("#role-popup-save").onclick = async () => {
    const label = host.querySelector("#role-popup-name").value.trim();
    const error = host.querySelector("#role-popup-error");
    error.textContent = "";
    if (!label) {
      error.textContent = "Role name is required";
      return;
    }
    const id = popup.dataset.id;
    try {
      const saved = await api(id ? `/api/user-roles/${encodeURIComponent(id)}` : "/api/user-roles", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify({ label })
      });
      state.accessMeta.roles = saved.roles;
      state.roleDefaults = saved.defaults;
      const select = form.querySelector("#user-role");
      select.innerHTML = saved.roles.map((role) => `<option value="${role.id}">${escapeHtml(role.label)}</option>`).join("");
      select.value = saved.role.id;
      if (!id) applyRoleDefaults(form);
      popup.hidden = true;
    } catch (err) {
      error.textContent = err.message;
    }
  };
  form.querySelectorAll(".pass-toggle").forEach((button) => {
    button.onclick = () => {
      const input = button.parentElement.querySelector("input");
      const reveal = input.type === "password";
      input.type = reveal ? "text" : "password";
      button.classList.toggle("revealed", reveal);
      button.title = reveal ? "Hide password" : "Show password";
      button.setAttribute("aria-label", button.title);
    };
  });
  lockUserPermissions(form);
  form.onsubmit = (event) => saveUserForm(event, draft);
}

function blankUser() {
  const role = "medianet_edit";
  return { displayName: "", username: "", email: "", role, active: true, permissions: structuredClone(state.roleDefaults[role]) };
}

function userForm(user) {
  const roles = state.accessMeta.roles;
  const tabs = state.accessMeta.tabs;
  const actions = state.accessMeta.actions;
  const locked = user.id ? !can("users", "edit") : !can("users", "create");
  return `<form id="user-form" class="user-form">
    ${userField("Full Name", "displayName", user.displayName || "", "text", true)}
    ${userField("Username", "username", user.username || "", "text", true)}
    ${userField("Email", "email", user.email || "", "email", false)}
    ${userField("Password", "password", "", "password", !user.id)}
    ${userField("Confirm Password", "confirm", "", "password", !user.id)}
    ${user.id ? `<p class="muted">Leave the password blank to keep the current one. Filling it in resets the password.</p>` : ""}
    <div class="form-row"><label>Role</label>
      <span class="role-add">
        <select id="user-role" name="role">${roles.map((role) => `<option value="${role.id}" ${role.id === user.role ? "selected" : ""}>${escapeHtml(role.label)}</option>`).join("")}</select>
        ${locked ? "" : `<button type="button" id="role-add">Add role</button><button type="button" id="role-edit">Edit role</button>`}
      </span>
    </div>
    <div class="form-row"><label>Account Status</label>
      <select name="active"><option value="true" ${user.active ? "selected" : ""}>Active</option><option value="false" ${user.active ? "" : "selected"}>Inactive</option></select>
    </div>
    <h3>Tab permissions</h3>
    <table class="perm-table">
      <thead><tr><th>Tab</th>${actions.map((action) => `<th>${escapeHtml(action)}</th>`).join("")}</tr></thead>
      <tbody>
        ${tabs.map((tab) => `<tr><th>${escapeHtml(tab.label)}</th>${actions.map((action) => `<td><input type="checkbox" data-tab="${tab.id}" data-action="${action}" ${user.permissions?.[tab.id]?.[action] ? "checked" : ""}></td>`).join("")}</tr>`).join("")}
      </tbody>
    </table>
    ${locked ? "" : `<div class="panel-actions"><button class="primary" type="submit">${user.id ? "Save user" : "Create user"}</button></div>`}
    <p id="user-error" class="error"></p>
  </form>`;
}

function userField(labelText, name, value, type, required) {
  const input = `<input name="${name}" type="${type}" value="${escapeHtml(value)}" ${required ? "required" : ""} autocomplete="off">`;
  const control = type === "password"
    ? `<div class="password-field">${input}<button type="button" class="pass-toggle" aria-label="Show password" title="Show password"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></button></div>`
    : input;
  return `<div class="form-row"><label>${labelText}</label>${control}</div>`;
}

function applyRoleDefaults(form) {
  const role = form.querySelector("#user-role").value;
  const permissions = state.roleDefaults[role];
  form.querySelectorAll("[data-tab]").forEach((box) => {
    if (permissions) {
      box.checked = Boolean(permissions[box.dataset.tab] && permissions[box.dataset.tab][box.dataset.action]);
    } else {
      box.checked = role !== "admin" && role !== "medianet_edit" && box.dataset.action === "view" && box.dataset.tab !== "users";
    }
    box.disabled = false;
  });
  lockUserPermissions(form);
}

function lockUserPermissions(form) {
  const adminRole = form.querySelector("#user-role").value === "admin";
  form.querySelectorAll('[data-tab="users"]').forEach((box) => {
    box.checked = adminRole;
    box.disabled = true;
  });
}

async function saveUserForm(event, draft) {
  event.preventDefault();
  const form = event.target;
  const error = form.querySelector("#user-error");
  error.textContent = "";
  const body = Object.fromEntries(new FormData(form).entries());
  if (body.password || body.confirm || !draft.id) {
    if (body.password !== body.confirm) {
      error.textContent = "Password and confirmation do not match";
      return;
    }
  }
  const permissions = {};
  form.querySelectorAll("[data-tab]").forEach((box) => {
    permissions[box.dataset.tab] = permissions[box.dataset.tab] || {};
    permissions[box.dataset.tab][box.dataset.action] = box.checked;
  });
  const payload = {
    displayName: body.displayName,
    username: body.username,
    email: body.email,
    role: body.role,
    active: body.active === "true",
    permissions
  };
  if (body.password) payload.password = body.password;
  try {
    await api(draft.id ? `/api/users/${draft.id}` : "/api/users", {
      method: draft.id ? "PUT" : "POST",
      body: JSON.stringify(payload)
    });
    await showUsers();
  } catch (err) {
    error.textContent = err.message;
  }
}
function currentPage() {
  return location.pathname.replace(/\/+$/, "") || "/";
}

let replacePageUrl = true;

function showPageUrl(path) {
  if (currentPage() !== path) history[replacePageUrl ? "replaceState" : "pushState"]({ page: path }, "", path);
  syncMapTools();
}

function syncMapTools() {
  const tools = document.querySelector(".map-tools");
  if (!tools) return;
  const onMap = state.view === "map" && currentPage() === "/network";
  tools.hidden = !onMap;
  if (!onMap) $("base-map-menu").hidden = true;
}

function backendPagePath(btn) {
  if (btn.dataset.typeKey) return `/backend/types/${encodeURIComponent(btn.dataset.typeKey)}`;
  if (btn.dataset.attrName) return `/backend/table-attributes/${encodeURIComponent(btn.dataset.attrName)}`;
  if (btn.dataset.defaultName) return `/backend/default-name/${encodeURIComponent(btn.dataset.defaultName)}`;
  if (btn.dataset.lookupKey) return `/backend/lookup/${encodeURIComponent(btn.dataset.lookupKey)}`;
  if (btn.dataset.themeKey) return `/backend/theme/${encodeURIComponent(btn.dataset.themeKey)}`;
  if (btn.dataset.ospiStyle) return `/backend/ospi-style/${encodeURIComponent(btn.dataset.ospiStyle)}`;
  if (btn.dataset.customStyle) return `/backend/custom-style/${encodeURIComponent(btn.dataset.customStyle)}`;
  if (btn.id === "settings-types-tab") return "/backend/types";
  if (btn.id === "backend-attributes-tab") return "/backend/table-attributes";
  if (btn.id === "backend-defaults-tab") return "/backend/default-name";
  if (btn.id === "backend-dropdowns-tab") return "/backend/dropdowns";
  if (btn.id === "backend-ospi-style-tab") return "/backend/ospi-style";
  if (btn.id === "backend-custom-style-tab") return "/backend/custom-style";
  return "";
}

function openBackendPage(path) {
  showPageUrl(path);
  document.querySelector('[data-panel="backend"]')?.classList.add("open");
  $("backend-list")?.classList.add("open");
  const rest = decodeURIComponent(path.replace(/^\/backend\/?/, ""));
  if (!rest) return;
  const [section, ...nameParts] = rest.split("/");
  const name = nameParts.join("/");
  if (name) {
    const button = [...document.querySelectorAll("#backend-list button")].find((item) =>
      item.dataset.typeKey === name || item.dataset.attrName === name || item.dataset.defaultName === name
      || item.dataset.lookupKey === name || item.dataset.themeKey === name || item.dataset.ospiStyle === name
      || item.dataset.customStyle === name
    );
    if (button) {
      button.click();
      return;
    }
  }
  const tabId = {
    types: "settings-types-tab",
    "table-attributes": "backend-attributes-tab",
    "default-name": "backend-defaults-tab",
    dropdowns: "backend-dropdowns-tab",
    "ospi-style": "backend-ospi-style-tab",
    "custom-style": "backend-custom-style-tab"
  }[section];
  if (tabId) document.getElementById(tabId)?.click();
}

function setViewMode(view) {
  state.view = view;
  $("reports-view").hidden = view !== "reports";
  $("users-view").hidden = view !== "users";
  $("side-title").textContent = view === "reports" ? "Reports" : view === "users" ? "Users" : "Network Map";
  document.querySelector('[data-panel="reports"]')?.classList.toggle("open", view === "reports");
  document.querySelector('[data-panel="users"]')?.classList.toggle("open", view === "users");
  showPageUrl(view === "users" ? "/users" : view === "map" ? "/network" : "/reports");
  syncMapTools();
}

async function showReports() {
  setViewMode("reports");
  closePanel();
  hideChartTip();
  try {
    const data = await api("/api/reports");
    renderDashKpis(data.networks || [], data.types || []);
    renderCountChart(data.networks || []);
    renderActivityChart(data.types || []);
    $("dash-stamp").textContent = new Date().toLocaleString(undefined, {
      weekday: "short", day: "numeric", month: "short", year: "numeric"
    });
  } catch (error) {
    $("report-count-chart").textContent = error.message;
    $("report-activity-chart").textContent = error.message;
  }
}

function showMapView() {
  setViewMode("map");
  hideChartTip();
}

function chartFillDefs(prefix) {
  return `<defs>
    <linearGradient id="${prefix}-h" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#1a8f7c"/>
      <stop offset="100%" stop-color="#4ee0c4"/>
    </linearGradient>
    <linearGradient id="${prefix}-v" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0%" stop-color="#1a8f7c"/>
      <stop offset="100%" stop-color="#4ee0c4"/>
    </linearGradient>
  </defs>`;
}

function renderDashKpis(networks, types) {
  const total = networks.reduce((sum, row) => sum + Number(row.count || 0), 0);
  const added = types.reduce((sum, row) => sum + Number(row.added || 0), 0);
  const usedTypes = types.filter((row) => Number(row.total || row.added || 0) > 0).length;
  $("dash-kpis").innerHTML = `
    <div class="kpi"><em>Spatial objects</em><strong>${total.toLocaleString()}</strong><span>All networks</span></div>
    <div class="kpi"><em>Networks</em><strong>${networks.length}</strong><span>${escapeHtml(networks.map((row) => row.name).join(", ") || "None")}</span></div>
    <div class="kpi"><em>Object classes</em><strong>${types.length}</strong><span>${usedTypes} with counts</span></div>
    <div class="kpi"><em>Added</em><strong>${added.toLocaleString()}</strong><span>Spatial objects</span></div>`;
}

function hideChartTip() {
  const tip = $("chart-tip");
  if (tip) tip.hidden = true;
  document.querySelectorAll(".chart-bar.hot").forEach((bar) => bar.classList.remove("hot"));
}

function showChartTip(event, bar) {
  const tip = $("chart-tip");
  const box = $("reports-view").getBoundingClientRect();
  document.querySelectorAll(".chart-bar.hot").forEach((item) => item.classList.remove("hot"));
  bar.classList.add("hot");
  tip.hidden = false;
  tip.innerHTML = `<b>${escapeHtml(bar.dataset.name)}</b><span>${escapeHtml(bar.dataset.series)}</span><strong>${Number(bar.dataset.value || 0).toLocaleString()}</strong>`;
  const width = tip.offsetWidth || 160;
  let x = event.clientX - box.left + 16;
  let y = event.clientY - box.top - 8;
  if (x + width + 12 > box.width) x = event.clientX - box.left - width - 12;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}

function bindChartTips(root) {
  root.querySelectorAll(".chart-bar").forEach((bar) => {
    bar.addEventListener("pointerenter", (event) => showChartTip(event, bar));
    bar.addEventListener("pointermove", (event) => showChartTip(event, bar));
    bar.addEventListener("pointerleave", hideChartTip);
  });
}

function renderCountChart(networks) {
  const rows = networks.length ? networks : [{ name: "None", count: 0 }];
  const max = niceMax(Math.max(...rows.map((row) => Number(row.count) || 0), 0));
  const ticks = 6;
  const W = 980;
  const left = 96;
  const right = 88;
  const top = 12;
  const rowH = 56;
  const axisH = 46;
  const H = top + rows.length * rowH + axisH;
  const innerW = W - left - right;
  const grid = Array.from({ length: ticks + 1 }, (_, i) => {
    const value = (max / ticks) * i;
    const x = left + (innerW * i) / ticks;
    const base = top + rows.length * rowH;
    return `<line x1="${x}" y1="${top}" x2="${x}" y2="${base}" stroke="#cfe4df"/>
      <text x="${x}" y="${base + 16}" text-anchor="middle" fill="#5d7a82" font-size="11">${formatTick(value)}</text>`;
  }).join("");
  const bars = rows.map((row, index) => {
    const count = Number(row.count) || 0;
    const y = top + index * rowH + 12;
    const width = max ? (count / max) * innerW : 0;
    return `<text x="${left - 12}" y="${y + 18}" text-anchor="end" fill="#0b3d4a" font-size="13" font-weight="600">${escapeHtml(row.name)}</text>
      <rect class="chart-bar" data-name="${escapeHtml(row.name)}" data-series="Total objects" data-value="${count}"
        x="${left}" y="${y}" width="${Math.max(width, count ? 4 : 0)}" height="28" rx="6" fill="url(#count-h)"/>
      <text x="${left + width + 10}" y="${y + 19}" fill="#0b3d4a" font-size="13" font-weight="700">${count.toLocaleString()}</text>`;
  }).join("");
  $("report-count-chart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="chart-svg">${chartFillDefs("count")}${grid}${bars}
    <text x="${left + innerW / 2}" y="${H - 4}" text-anchor="middle" fill="#5d7a82" font-size="12">Total</text></svg>
    <div class="chart-legend"><span><i class="lg-added"></i>Total</span></div>`;
  bindChartTips($("report-count-chart"));
}

function renderActivityChart(typeRows) {
  const source = typeRows && typeRows.length
    ? typeRows
    : REPORT_TYPE_ORDER.map((name) => ({ name, added: 0, modified: 0 }));
  const types = source.map((row) => ({
    key: row.name || row.x_type,
    added: Number(row.added || 0),
    modified: Number(row.modified || 0)
  }));
  const max = niceMax(Math.max(...types.map((item) => Math.max(item.added, item.modified)), 0));
  const ticks = 4;
  const W = 980;
  const left = 52;
  const right = 16;
  const top = 16;
  const bottom = 86;
  const H = 360;
  const innerW = W - left - right;
  const innerH = H - top - bottom;
  const groupW = innerW / types.length;
  const barW = Math.max(8, Math.min(16, groupW * 0.28));
  const grid = Array.from({ length: ticks + 1 }, (_, i) => {
    const value = max - (max / ticks) * i;
    const y = top + (innerH * i) / ticks;
    return `<line x1="${left}" y1="${y}" x2="${W - right}" y2="${y}" stroke="#cfe4df"/>
      <text x="${left - 8}" y="${y + 4}" text-anchor="end" fill="#5d7a82" font-size="11">${formatTick(value)}</text>`;
  }).join("");
  const bars = types.map((item, index) => {
    const gx = left + index * groupW;
    const addedH = max ? (item.added / max) * innerH : 0;
    const modifiedH = max ? (item.modified / max) * innerH : 0;
    const base = top + innerH;
    const ax = gx + (groupW - barW * 2 - 3) / 2;
    const labelX = gx + groupW / 2;
    const addedBar = `<rect class="chart-bar" data-name="${escapeHtml(item.key)}" data-series="added" data-value="${item.added}"
        x="${ax}" y="${base - Math.max(addedH, item.added ? 2 : 0)}" width="${barW}" height="${Math.max(addedH, item.added ? 2 : 0)}" rx="3" fill="url(#activity-v)"/>`;
    const modifiedBar = `<rect class="chart-bar" data-name="${escapeHtml(item.key)}" data-series="modified" data-value="${item.modified}"
        x="${ax + barW + 3}" y="${base - Math.max(modifiedH, item.modified ? 2 : 0)}" width="${barW}" height="${Math.max(modifiedH, item.modified ? 2 : 0)}" rx="3" fill="#2c3338"/>`;
    return `${addedBar}${modifiedBar}
      <text x="${labelX}" y="${base + 14}" text-anchor="end" fill="#0b3d4a" font-size="11" transform="rotate(-40 ${labelX} ${base + 14})">${escapeHtml(item.key)}</text>`;
  }).join("");
  $("report-activity-chart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="chart-svg">${chartFillDefs("activity")}${grid}${bars}
    <text x="${left + innerW / 2}" y="${H - 6}" text-anchor="middle" fill="#5d7a82" font-size="12">Spatial Objects</text>
    <text x="14" y="${top + innerH / 2}" text-anchor="middle" fill="#5d7a82" font-size="12" transform="rotate(-90 14 ${top + innerH / 2})"># Entries</text></svg>
    <div class="chart-legend"><span><i class="lg-added"></i>added</span><span><i class="lg-modified"></i>modified</span></div>`;
  bindChartTips($("report-activity-chart"));
}

const OSP_SETTING_DEFAULTS = {
  "Line Highlight": "#00ff0087",
  "Route Highlight": "#ffff0087",
  "Work Order Highlight": "#f0802787",
  "Highlight Stroke Width": "20",
  "Line Off-Highlight": "#afffaf87",
  "Route Off-Highlight": "#ffffaf87",
  "Work Order Off-Highlight": "#ffd4b087",
  "Off-Highlight Stroke Width": "20",
  "Display Units": "m",
  "Coordinate Format": "dd",
  "New Access Point": "single",
  "New Building": "single",
  "New Cable Span": "single",
  "New Doc": "single",
  "New Duct Bank": "single",
  "New Plan Line": "single",
  "New Plan Point": "single",
  "New Pole": "multi",
  "New Slack Loop": "multi",
  "New Splice Point": "multi",
  "New Termination Point": "multi",
  "New Building shape": "polygon",
  "ISP View default display": "expanded",
  "Attenuation (db/km)": ".5",
  "Connector (db)": ".2",
  "Splice (db)": ".6",
  "style preference": "base",
  "Building KMZ style": "shape",
  "Access Point KMZ style": "shape",
  "Enclosure KMZ style": "shape",
  "Term Point KMZ style": "shape",
  "Slack KMZ style": "shape"
};

function settingsChoice(name, options, selected) {
  return `<div class="form-row"><label>${escapeHtml(name)}</label><select name="${escapeHtml(name)}">${options.map((option) => `<option ${String(selected) === option ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}</select></div>`;
}

function settingsColorField(name, value, enabled) {
  const color = value || "#00000087";
  return `<div class="form-row"><label>${escapeHtml(name)}</label>
    <div class="settings-color">
      <input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(color)}">
      <button type="button" class="ospi-swatch settings-swatch" data-settings-color="${escapeHtml(name)}" data-color="${escapeHtml(color)}" style="background:${ospiCssColor(color)}" title="${escapeHtml(color)}" ${enabled ? "" : "disabled data-disabled=1"}></button>
    </div>
  </div>`;
}

function showSettings() {
  showPageUrl("/settings");
  let win = document.querySelector("main .float-win.settings-win");
  if (win) {
    win.classList.remove("minimized");
    bringWindow(win);
    syncWindowDock();
    return;
  }
  const saved = state.settings.osp || {};
  const settingValue = (name) => {
    const current = saved[name];
    if (current == null || current === "" || current === "on" || current === "off") {
      return OSP_SETTING_DEFAULTS[name] ?? current;
    }
    return current;
  };
  const canEdit = can("preferences", "save");
  const flag = (name, fallback = false) => `<label class="check"><input type="checkbox" name="${escapeHtml(name)}" ${saved[name] === true || (saved[name] == null && fallback) ? "checked" : ""}> ${escapeHtml(name)}</label>`;
  openPanel("Settings", `
    <form id="settings-form">
      <label class="check"><input type="checkbox" name="showLabels" ${state.settings.showLabels !== false ? "checked" : ""}> Show names on the map from zoom 16</label>
      <div class="form-row"><label>Base map</label>
        <select name="mapType">
          ${["roadmap", "terrain", "satellite", "hybrid"].map((type) => `<option ${state.map.getMapTypeId() === type ? "selected" : ""}>${type}</option>`).join("")}
        </select>
      </div>
      <h3>Map</h3>
      ${settingsColorField("Line Highlight", settingValue("Line Highlight"), canEdit)}
      ${settingsColorField("Route Highlight", settingValue("Route Highlight"), canEdit)}
      ${settingsColorField("Work Order Highlight", settingValue("Work Order Highlight"), canEdit)}
      ${row("Highlight Stroke Width", "Highlight Stroke Width", settingValue("Highlight Stroke Width"), true)}
      ${flag("Enable Off-Highlighting")}
      ${settingsColorField("Line Off-Highlight", settingValue("Line Off-Highlight"), canEdit)}
      ${settingsColorField("Route Off-Highlight", settingValue("Route Off-Highlight"), canEdit)}
      ${settingsColorField("Work Order Off-Highlight", settingValue("Work Order Off-Highlight"), canEdit)}
      ${row("Off-Highlight Stroke Width", "Off-Highlight Stroke Width", settingValue("Off-Highlight Stroke Width"), true)}
      ${settingsChoice("Display Units", ["m", "ft"], settingValue("Display Units"))}
      ${settingsChoice("Coordinate Format", ["dd", "dms"], settingValue("Coordinate Format"))}
      ${flag("Zoom when show on Map")}
      ${flag("Include ISP items in Map Selection")}
      <h3>Map Edit Behavior</h3>
      ${settingsChoice("New Access Point", ["single", "multi"], settingValue("New Access Point"))}
      ${settingsChoice("New Building", ["single", "multi"], settingValue("New Building"))}
      ${settingsChoice("New Cable Span", ["single", "multi"], settingValue("New Cable Span"))}
      ${settingsChoice("New Doc", ["single", "multi"], settingValue("New Doc"))}
      ${settingsChoice("New Duct Bank", ["single", "multi"], settingValue("New Duct Bank"))}
      ${settingsChoice("New Plan Line", ["single", "multi"], settingValue("New Plan Line"))}
      ${settingsChoice("New Plan Point", ["single", "multi"], settingValue("New Plan Point"))}
      ${settingsChoice("New Pole", ["single", "multi"], settingValue("New Pole"))}
      ${settingsChoice("New Slack Loop", ["single", "multi"], settingValue("New Slack Loop"))}
      ${settingsChoice("New Splice Point", ["single", "multi"], settingValue("New Splice Point"))}
      ${settingsChoice("New Termination Point", ["single", "multi"], settingValue("New Termination Point"))}
      ${settingsChoice("New Building shape", ["rectangle", "polygon"], settingValue("New Building shape"))}
      <h3>Editor Options</h3>
      ${flag("Auto open Attribute Editor after new map object")}
      ${settingsChoice("ISP View default display", ["expanded", "collapsed"], settingValue("ISP View default display"))}
      ${flag("Enable multiple search values")}
      ${flag("Export changes on Batch Update", true)}
      ${flag("Port Propagation on Batch Update", true)}
      ${flag("Refresh controls during Propagation", true)}
      ${flag("Auto close progress windows", true)}
      ${flag("Export results for progress windows", true)}
      ${flag("Show warning when modifying fibers with Saved Routes", true)}
      <h3>Default Loss Options</h3>
      ${row("Attenuation (db/km)", "Attenuation (db/km)", settingValue("Attenuation (db/km)"), true)}
      ${row("Connector (db)", "Connector (db)", settingValue("Connector (db)"), true)}
      ${row("Splice (db)", "Splice (db)", settingValue("Splice (db)"), true)}
      <h3>KMZ Export</h3>
      ${settingsChoice("style preference", ["base", "theme"], settingValue("style preference"))}
      ${settingsChoice("Building KMZ style", ["shape", "icon"], settingValue("Building KMZ style"))}
      ${settingsChoice("Access Point KMZ style", ["shape", "icon"], settingValue("Access Point KMZ style"))}
      ${settingsChoice("Enclosure KMZ style", ["shape", "icon"], settingValue("Enclosure KMZ style"))}
      ${settingsChoice("Term Point KMZ style", ["shape", "icon"], settingValue("Term Point KMZ style"))}
      ${settingsChoice("Slack KMZ style", ["shape", "icon"], settingValue("Slack KMZ style"))}
      ${canEdit ? `<div class="panel-actions"><button class="primary" type="submit">Update</button></div>` : `<p class="muted">Saving settings is turned off for your account.</p>`}
    </form>`);
  win = $("float-panel");
  win?.classList.add("settings-win");
  const settingsForm = win?.querySelector("form") || $("panel-body").querySelector("form");
  settingsForm.querySelectorAll("[data-settings-color]").forEach((button) => {
    button.onclick = (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (button.disabled) return;
      const hidden = button.parentElement.querySelector("input[type=hidden]");
      openOspiPalette(button, hidden?.value || button.dataset.color, (picked) => {
        const rgb = ospiCssColor(picked);
        const prev = String(hidden?.value || button.dataset.color || "");
        const alpha = /^#[0-9a-fA-F]{8}$/.test(prev) ? prev.slice(7, 9) : "87";
        const next = `${rgb}${alpha}`;
        if (hidden) hidden.value = next;
        button.dataset.color = next;
        button.style.background = ospiCssColor(next);
        button.title = next;
      });
    };
  });
  if (!canEdit) {
    settingsForm.querySelectorAll("input, select, button.settings-swatch").forEach((field) => { field.disabled = true; });
    settingsForm.onsubmit = (event) => event.preventDefault();
    return;
  }
  settingsForm.onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    state.settings.showLabels = form.get("showLabels") === "on";
    state.settings.mapType = form.get("mapType");
    const osp = {};
    for (const [key, value] of form.entries()) {
      if (key === "showLabels" || key === "mapType") continue;
      osp[key] = value === "on" && event.target.elements[key]?.type === "checkbox" ? true : value;
    }
    event.target.querySelectorAll("input[type=checkbox]").forEach((box) => {
      if (box.name !== "showLabels") osp[box.name] = box.checked;
    });
    state.settings.osp = osp;
    state.map.setMapTypeId(state.settings.mapType);
    await api("/api/settings", { method: "PUT", body: JSON.stringify({ showLabels: state.settings.showLabels, mapType: state.settings.mapType, osp }) });
    loadFeatures();
    closePanel();
  };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

$("reports-view").addEventListener("scroll", hideChartTip);
$("app-brand")?.addEventListener("click", () => {
  if (!state.user) return;
  document.querySelector('[data-panel="preferences"]')?.classList.toggle("open");
});
$("logout").onclick = () => { $("logout-ask").hidden = false; };
$("logout-ask-no").onclick = () => { $("logout-ask").hidden = true; };
$("logout-ask").addEventListener("click", (event) => { if (event.target === $("logout-ask")) $("logout-ask").hidden = true; });
$("logout-ask-yes").onclick = () => {
  sessionStorage.removeItem("osp_token");
  location.reload();
};
$("panel-close").onclick = closePanel;
$("search-clear").onclick = () => { $("search").value = ""; $("search-results").innerHTML = ""; };
let searchTimer;
$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const q = $("search").value.trim();
    if (!q) { $("search-results").innerHTML = ""; return; }
    const rows = await api(`/api/search?networkId=${state.network.id}&q=${encodeURIComponent(q)}`);
    $("search-results").innerHTML = rows.map((row) => `<button type="button" data-id="${row.id}"><strong>${escapeHtml(row.name || "(unnamed)")}</strong><br><small>${escapeHtml(row.typeLabel)} ${row.sourceId || ""}</small></button>`).join("") || `<button type="button" disabled>No matches</button>`;
    $("search-results").querySelectorAll("[data-id]").forEach((button) => {
      button.onclick = async () => {
        $("search-results").innerHTML = "";
        showMapView();
        closePanel();
        await zoomToFeature(Number(button.dataset.id));
      };
    });
  }, 250);
});
$("search").addEventListener("keydown", async (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  clearTimeout(searchTimer);
  const q = $("search").value.trim();
  if (!q || !state.network) return;
  const rows = await api(`/api/search?networkId=${state.network.id}&q=${encodeURIComponent(q)}`);
  $("search-results").innerHTML = rows.map((row) => `<button type="button" data-id="${row.id}"><strong>${escapeHtml(row.name || "(unnamed)")}</strong><br><small>${escapeHtml(row.typeLabel)} ${row.sourceId || ""}</small></button>`).join("") || `<button type="button" disabled>No matches</button>`;
  const first = rows[0];
  if (!first) return;
  $("search-results").innerHTML = "";
  showMapView();
  closePanel();
  await zoomToFeature(first.id);
});

$("zoom-in").onclick = () => stepMapZoom(1);
$("zoom-out").onclick = () => stepMapZoom(-1);
$("base-map-btn").onclick = () => { $("base-map-menu").hidden = !$("base-map-menu").hidden; };
$("base-map-menu").querySelectorAll("button").forEach((button) => {
  button.onclick = () => { state.map.setMapTypeId(button.dataset.map); $("base-map-menu").hidden = true; };
});
$("back-view").onclick = () => {
  if (state.history.length < 2) return;
  state.future.push(state.history.pop());
  goView(state.history[state.history.length - 1]);
  $("next-view").disabled = false;
};
$("next-view").onclick = () => {
  const view = state.future.pop();
  if (!view) return;
  state.history.push(view);
  goView(view);
  $("next-view").disabled = state.future.length === 0;
};
document.addEventListener("click", (event) => {
  if (!event.target.closest("#context-menu")) hideMenu();
});
$("context-menu").addEventListener("wheel", (event) => {
  event.stopPropagation();
  const panel = event.target.closest(".ctx-sub");
  if (!panel || panel.scrollHeight <= panel.clientHeight + 1) return;
  event.preventDefault();
  const max = panel.scrollHeight - panel.clientHeight;
  panel.scrollTop = Math.max(0, Math.min(max, panel.scrollTop + event.deltaY));
}, { passive: false });
window.addEventListener("mouseup", () => {
  endMoveDrag();
  endShapeDrag();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    hideMenu();
    if (state.shapeEdit) {
      cancelShapeEdit();
      return;
    }
    if (state.moveEdit) cancelMoveEdit();
    if (state.drawMode !== "select") {
      setDrawMode("select");
      toast("Draw canceled");
    }
  }
  if (event.key === "Enter" && state.drawMode !== "select") finishDraft();
});

if (state.token) {
  boot().catch((error) => showLogin(error.message));
}
window.addEventListener("popstate", () => {
  if (!state.user) return;
  const path = currentPage();
  const remember = replacePageUrl;
  replacePageUrl = true;
  if (path === "/users" && isAdmin()) showUsers();
  else if (path === "/network" && can("network", "view")) showMapView();
  else if (path === "/reports" && can("reports", "view")) showReports();
  else if (path === "/log" && can("log", "view")) showLog();
  else if (path === "/settings" && can("preferences", "view")) showSettings();
  else if (path.startsWith("/backend") && isAdmin()) openBackendPage(path);
  replacePageUrl = remember;
});
