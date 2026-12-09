export const TABS = [
  { id: "network", label: "Network" },
  { id: "reports", label: "Reports" },
  { id: "preferences", label: "Settings" },
  { id: "log", label: "Log" },
  { id: "users", label: "Users" }
];

const HIDDEN_TABS = [
  { id: "types", label: "Types" },
  { id: "attributes", label: "Table Attributes" },
  { id: "themes", label: "Themes" },
  { id: "maptools", label: "Map" },
  { id: "alarms", label: "Alarm Viewer" },
  { id: "notes", label: "Field Notes" }
];

const NETWORK_LINKED = new Set(["maptools", "alarms", "notes", "attributes"]);
const ADMIN_ONLY = new Set(["types", "themes"]);

function allTabs() {
  return [...TABS, ...HIDDEN_TABS];
}

export const ACTIONS = ["view", "create", "edit", "delete", "save"];

export const ROLES = [
  { id: "admin", label: "Admin" },
  { id: "medianet_edit", label: "Medianet_Edit" },
  { id: "sales", label: "Sales" }
];

const extraRoles = [];

export function setExtraRoles(roles) {
  extraRoles.splice(0, extraRoles.length, ...(roles || []));
}

export function allRoles() {
  const known = new Set(ROLES.map((role) => role.id));
  const labels = new Map(extraRoles.filter((role) => known.has(role.id)).map((role) => [role.id, role.label]));
  const base = ROLES.map((role) => labels.has(role.id) ? { id: role.id, label: labels.get(role.id) } : role);
  return [...base, ...extraRoles.filter((role) => role && role.id && !known.has(role.id))];
}

function flags(on) {
  return Object.fromEntries(ACTIONS.map((action) => [action, on]));
}

function applyHiddenTabs(permissions, role) {
  const network = permissions.network || flags(false);
  for (const tab of HIDDEN_TABS) {
    if (role === "admin") {
      permissions[tab.id] = flags(true);
    } else if (NETWORK_LINKED.has(tab.id)) {
      permissions[tab.id] = { ...network };
    } else if (ADMIN_ONLY.has(tab.id)) {
      permissions[tab.id] = flags(false);
    }
  }
  return permissions;
}

export function defaultPermissions(role) {
  const permissions = Object.fromEntries(allTabs().map((tab) => [tab.id, flags(false)]));
  if (role === "admin") {
    for (const tab of allTabs()) permissions[tab.id] = flags(true);
    return permissions;
  }
  if (role === "medianet_edit") {
    for (const tab of TABS) permissions[tab.id] = flags(tab.id !== "users");
    return applyHiddenTabs(permissions, role);
  }
  for (const tab of TABS) {
    permissions[tab.id] = flags(false);
    permissions[tab.id].view = tab.id !== "users";
  }
  return applyHiddenTabs(permissions, role);
}

export function sanitizePermissions(input, role) {
  const permissions = Object.fromEntries(allTabs().map((tab) => [tab.id, flags(false)]));
  for (const tab of TABS) {
    const row = input && input[tab.id];
    if (!row || typeof row !== "object") continue;
    for (const action of ACTIONS) permissions[tab.id][action] = Boolean(row[action]);
  }
  return applyHiddenTabs(permissions, role);
}

export function allowed(user, tab, action) {
  return Boolean(user && user.permissions && user.permissions[tab] && user.permissions[tab][action]);
}

export function roleLabel(role) {
  return allRoles().find((item) => item.id === role)?.label || role;
}
