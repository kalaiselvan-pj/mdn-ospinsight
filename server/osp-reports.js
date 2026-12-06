const OSP_REPORT_TYPES = [
  ["ap", "access_point"],
  ["bdg", "building"],
  ["cab", "cable"],
  ["db", "ductbank"],
  ["sp", "splice point"],
  ["tp", "term. point"],
  ["sla", "slack"],
  ["pole", "pole"],
  ["pln", "pole_line"],
  ["doc", "doc"],
  [null, "route"]
];

function mapOspTypes(rows) {
  const found = new Map(rows.map((row) => [row.x_type, row]));
  return OSP_REPORT_TYPES.map(([xType, name]) => {
    const row = (xType && found.get(xType)) || {};
    return {
      name,
      x_type: xType,
      added: Number(row.added || 0),
      modified: Number(row.modified || row.updated || 0),
      total: Number(row.total || 0)
    };
  });
}

function sumModifyReport(payload) {
  const rows = Array.isArray(payload) ? payload : [];
  const first = rows[0]?.amList || [];
  const added = first.map(() => 0);
  const updated = first.map(() => 0);
  for (const row of rows) {
    (row.amList || []).forEach((item, index) => {
      added[index] += Number(item.added || 0);
      updated[index] += Number(item.updated || item.modified || 0);
    });
  }
  return first.map((item, index) => ({
    name: item.name,
    added: added[index],
    modified: updated[index],
    total: added[index] + updated[index]
  }));
}

const jar = new Map();
let cached = { token: "", at: 0 };

function storeCookies(response) {
  const list = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  for (const cookie of list) {
    const pair = cookie.split(";")[0];
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

function cookieHeader() {
  return [...jar.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
}

async function request(url, options = {}, hops = 0) {
  const response = await fetch(url, {
    ...options,
    redirect: "manual",
    headers: { ...(options.headers || {}), cookie: cookieHeader() }
  });
  storeCookies(response);
  if ([301, 302, 303, 307, 308].includes(response.status) && hops < 5) {
    return request(new URL(response.headers.get("location"), url).href, { method: "GET" }, hops + 1);
  }
  return response;
}

async function ospLogin() {
  if (cached.token && Date.now() - cached.at < 20 * 60 * 1000) return cached.token;
  const base = (process.env.OSP_BASE_URL || "http://103.84.132.26").replace(/\/$/, "");
  const clientId = process.env.OSP_CLIENT_ID;
  const clientSecret = process.env.OSP_CLIENT_SECRET;
  const username = process.env.OSP_USER || "Medianet_Edit";
  const password = process.env.OSP_PASSWORD || "";
  if (!password || !clientId || !clientSecret) return "";
  jar.clear();
  await request(`${base}/ospauth/OAuth/Authorize?scope=afo&client_id=${clientId}&redirect_uri=none&response_type=code`);
  const auth = await request(`${base}/OSPAuth/OAuth/Authenticate`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ login: username, password })
  });
  const html = await auth.text();
  const match = html.match(/CODE='([^']+)'/);
  if (!match || match[1] === "notauthorized") return "";
  const tokenResponse = await fetch(`${base}/ospauth/Ws/Token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader() },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: match[1],
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: "none"
    })
  });
  const tokenJson = await tokenResponse.json();
  const token = tokenJson?.data?.access_token || "";
  if (token) cached = { token, at: Date.now() };
  return token;
}

async function ospWs(pathname, body = null) {
  const token = await ospLogin();
  if (!token) return null;
  const base = (process.env.OSP_BASE_URL || "http://103.84.132.26").replace(/\/$/, "");
  const response = await fetch(base + pathname, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const json = await response.json().catch(() => null);
  if (!json) return null;
  return json.successful === false ? null : (json.data ?? json);
}

export async function fetchLiveOspReports() {
  const [counts, modify] = await Promise.all([
    ospWs("/web9/OspReportsWs/GetAllNetworkCounts", {}),
    ospWs("/web9/OspReportsWs/GetObjectModifyReport", {})
  ]);
  if (!counts && !modify) return null;
  return {
    source: "ospinsight",
    networks: Array.isArray(counts) ? counts.map((row) => ({
      name: row.network || row.name,
      count: Number(row.count || row.totalItems || 0)
    })) : [],
    types: modify ? sumModifyReport(modify) : []
  };
}

const spliceDiagramCache = new Map();
let spliceTypeDisplay = null;

const SPLICE_DISPLAY = [
  ["fusion", "fx"],
  ["mechanical", "mx"],
  ["butt splice", "butt"],
  ["mass fuse", "mass"],
  ["patchcord", "patch"],
  ["pending", "+"],
  ["proposed", "+"],
  ["punch down", "punch"],
  ["rap ribb", "rib"],
  ["rotary", "rot"],
  ["no splice", ""],
  ["Fast connector", ""]
];

function spliceRanges(span, splices, display) {
  const covered = new Set();
  const ranges = [];
  for (const splice of splices) {
    const side = String(splice.aSpanId) === String(span.spanId) ? "a" : String(splice.bSpanId) === String(span.spanId) ? "b" : "";
    if (!side) continue;
    const from = Number(splice[`${side}From`]);
    const to = Number(splice[`${side}To`]);
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    const tag = display.get(splice.type);
    ranges.push({ from, label: tag ? `${from} - ${to} (${tag})` : `${from} - ${to}` });
    for (let fiber = from; fiber <= to; fiber += 1) covered.add(fiber);
  }
  const count = Number(span.count) || 0;
  let start = null;
  const close = (end) => {
    if (start == null) return;
    ranges.push({ from: start, label: `${start} - ${end}` });
    start = null;
  };
  for (let fiber = 1; fiber <= count; fiber += 1) {
    if (covered.has(fiber)) close(fiber - 1);
    else if (start == null) start = fiber;
  }
  close(count);
  ranges.sort((a, b) => a.from - b.from);
  return ranges.map((range) => range.label);
}

function diagramFromSpliceInfo(info, types) {
  const display = new Map((types || []).map((row) => [row.type, String(row.display || "").trim()]));
  const splices = Array.isArray(info.spliceList) ? info.spliceList : [];
  const cards = (info.spanList || []).map((span) => ({
    kind: span.isSplitter ? "splitter" : "span",
    name: String(span.spanId),
    locateId: span.locateId,
    seq: span.sequence,
    count: Number(span.count) || 0,
    ports: spliceRanges(span, splices, display)
  }));
  const connections = splices.map((splice) => {
    const from = cards.find((card) => card.name === String(splice.aSpanId));
    const to = cards.find((card) => card.name === String(splice.bSpanId));
    return {
      aSpan: String(splice.aSpanId),
      aKind: splice.aIsSplitter || from?.kind === "splitter" ? "splitter" : "span",
      aCount: from?.count || 0,
      aFrom: Number(splice.aFrom),
      aTo: Number(splice.aTo),
      bSpan: String(splice.bSpanId),
      bKind: splice.bIsSplitter || to?.kind === "splitter" ? "splitter" : "span",
      bCount: to?.count || 0,
      bFrom: Number(splice.bFrom),
      bTo: Number(splice.bTo),
      type: splice.type || "fusion",
      tray: splice.tray == null ? "" : String(splice.tray)
    };
  }).filter((conn) => Number.isFinite(conn.aFrom) && Number.isFinite(conn.bFrom));
  const links = [];
  const seen = new Set();
  for (const conn of connections) {
    const key = `${conn.aKind}:${conn.aSpan}:${conn.aFrom}-${conn.aTo}>${conn.bKind}:${conn.bSpan}:${conn.bFrom}-${conn.bTo}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({
      fromKind: conn.aKind,
      from: conn.aSpan,
      toKind: conn.bKind,
      to: conn.bSpan,
      aFrom: conn.aFrom,
      aTo: conn.aTo,
      bFrom: conn.bFrom,
      bTo: conn.bTo
    });
  }
  return {
    header: {
      name: info.name || "",
      location: info.address || "",
      addressNotes: info.addressnotes || "",
      manufacturer: info.manufacturer || "",
      partNumber: info.casepn || "",
      comments: info.splicecomments || ""
    },
    cards,
    splitters: cards.filter((card) => card.kind === "splitter"),
    spans: cards.filter((card) => card.kind === "span"),
    links,
    connections
  };
}

export function connectionsFromDiagram(diagram) {
  if (!diagram || !Array.isArray(diagram.connections)) return [];
  return diagram.connections;
}

export function applySpliceConnections(diagram, connections) {
  const source = diagram || { header: {}, cards: [] };
  const cards = (source.cards || []).map((card) => ({ ...card, name: String(card.name) }));
  const ensure = (span, kind, fiber, count) => {
    let card = cards.find((item) => item.name === String(span));
    if (!card) {
      card = { kind: kind === "splitter" ? "splitter" : "span", name: String(span), locateId: "", seq: "", count: 0, ports: [] };
      cards.push(card);
    }
    if (kind === "splitter") card.kind = "splitter";
    card.count = Math.max(Number(card.count) || 0, Number(fiber) || 0, Number(count) || 0);
    return card;
  };
  const splices = (connections || []).map((conn) => {
    ensure(conn.aSpan, conn.aKind, conn.aTo, conn.aCount);
    ensure(conn.bSpan, conn.bKind, conn.bTo, conn.bCount);
    return {
      aSpanId: String(conn.aSpan),
      bSpanId: String(conn.bSpan),
      aFrom: Number(conn.aFrom),
      aTo: Number(conn.aTo),
      bFrom: Number(conn.bFrom),
      bTo: Number(conn.bTo),
      type: conn.type || "fusion"
    };
  });
  const display = new Map(SPLICE_DISPLAY);
  for (const card of cards) {
    card.ports = spliceRanges({ spanId: card.name, count: card.count }, splices, display);
  }
  const links = [];
  const seen = new Set();
  for (const conn of connections || []) {
    const from = cards.find((card) => card.name === String(conn.aSpan));
    const to = cards.find((card) => card.name === String(conn.bSpan));
    if (!from || !to) continue;
    const key = `${from.name}:${conn.aFrom}-${conn.aTo}>${to.name}:${conn.bFrom}-${conn.bTo}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({
      fromKind: from.kind,
      from: from.name,
      toKind: to.kind,
      to: to.name,
      aFrom: Number(conn.aFrom),
      aTo: Number(conn.aTo),
      bFrom: Number(conn.bFrom),
      bTo: Number(conn.bTo)
    });
  }
  return {
    ...source,
    cards,
    splitters: cards.filter((card) => card.kind === "splitter"),
    spans: cards.filter((card) => card.kind === "span"),
    links,
    connections: connections || []
  };
}

export async function fetchSpliceDiagram(xType, sourceId) {
  const key = `${xType}:${sourceId}`;
  const cached = spliceDiagramCache.get(key);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.diagram;
  if (!spliceTypeDisplay) {
    const types = await ospWs("/web9/SplicingController/getBaseSpliceTypes", { httpVerb: "get", networkId: 1 });
    spliceTypeDisplay = Array.isArray(types) ? types : [];
  }
  const info = await ospWs("/web9/SplicingController/getSpliceInfo", {
    httpVerb: "get",
    networkId: 1,
    networkEntityType: xType,
    networkEntityId: Number(sourceId)
  });
  if (!info || !Array.isArray(info.spanList)) return null;
  const diagram = diagramFromSpliceInfo(info, spliceTypeDisplay);
  spliceDiagramCache.set(key, { at: Date.now(), diagram });
  return diagram;
}

export { mapOspTypes };
