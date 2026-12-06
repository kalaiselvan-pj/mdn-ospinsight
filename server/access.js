export const TABS = [
  { id: "network", label: "Network" },
  { id: "reports", label: "Reports" },
  { id: "preferences", label: "General" },
  { id: "types", label: "Default Types" },
  { id: "attributes", label: "Default Attributes" },
  { id: "themes", label: "Themes" },
  { id: "maptools", label: "Map" },
  { id: "alarms", label: "Alarm Viewer" },
  { id: "notes", label: "Field Notes" },
  { id: "log", label: "Log" },
  { id: "users", label: "Users" }
];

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

export function defaultPermissions(role) {
  const permissions = Object.fromEntries(TABS.map((tab) => [tab.id, flags(false)]));
  if (role === "admin") {
    for (const tab of TABS) permissions[tab.id] = flags(true);
  } else if (role === "medianet_edit") {
    for (const tab of TABS) permissions[tab.id] = flags(tab.id !== "users");
  } else if (role === "sales") {
    permissions.network = { view: true, create: false, edit: false, delete: false, save: false };
    permissions.reports = { view: true, create: false, edit: false, delete: false, save: false };
  }
  return permissions;
}

export function sanitizePermissions(input) {
  const permissions = Object.fromEntries(TABS.map((tab) => [tab.id, flags(false)]));
  for (const tab of TABS) {
    const row = input && input[tab.id];
    if (!row || typeof row !== "object") continue;
    for (const action of ACTIONS) permissions[tab.id][action] = Boolean(row[action]);
  }
  return permissions;
}

export function allowed(user, tab, action) {
  return Boolean(user && user.permissions && user.permissions[tab] && user.permissions[tab][action]);
}

export function roleLabel(role) {
  return allRoles().find((item) => item.id === role)?.label || role;
}
