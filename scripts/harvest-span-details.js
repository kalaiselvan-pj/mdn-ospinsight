import fs from "fs";
import dotenv from "dotenv";
import pg from "pg";

dotenv.config();

const base = (process.env.OSP_BASE_URL || "http://103.84.132.26").replace(/\/$/, "");
const jar = new Map();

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

await request(`${base}/ospauth/OAuth/Authorize?scope=afo&client_id=${process.env.OSP_CLIENT_ID}&redirect_uri=none&response_type=code`);
const auth = await request(`${base}/OSPAuth/OAuth/Authenticate`, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ login: process.env.OSP_USER || "", password: process.env.OSP_PASSWORD || "" })
});
const html = await auth.text();
const match = html.match(/CODE='([^']+)'/);
if (!match || match[1] === "notauthorized") throw new Error("login failed");
const tokenResponse = await fetch(`${base}/ospauth/Ws/Token`, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader() },
  body: new URLSearchParams({
    grant_type: "authorization_code",
    code: match[1],
    client_id: process.env.OSP_CLIENT_ID,
    client_secret: process.env.OSP_CLIENT_SECRET,
    redirect_uri: "none"
  })
});
const tokenJson = await tokenResponse.json();
const accessToken = tokenJson.data?.access_token;
if (!accessToken) throw new Error("no token");

async function read(pathname, method = "GET", body) {
  const response = await fetch(base + pathname, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { "content-type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  if (!response.ok || !json?.successful) {
    throw new Error(`${pathname} ${response.status}`);
  }
  return json.data;
}

function slimLength(data) {
  return {
    spanUnits: data?.spanUnits || "",
    rows: (data?.rows || []).map((row) => ({
      xType: row.xType,
      xId: row.xId,
      xName: row.xName,
      spanlengthId: row.spanlengthId,
      ord: row.ord,
      lengthIn: row.lengthIn,
      lengthOut: row.lengthOut,
      totalLength: row.totalLength,
      totalLengthStandard: row.totalLengthStandard,
      updatetime: row.updatetime
    }))
  };
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await pool.query(`
  CREATE TABLE IF NOT EXISTS span_details (
    span_id integer PRIMARY KEY,
    properties jsonb NOT NULL DEFAULT '{}',
    length_detail jsonb NOT NULL DEFAULT '{}',
    fetched_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS strands (
    strand_id integer PRIMARY KEY,
    span_id integer NOT NULL,
    num integer,
    properties jsonb NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS strands_span_idx ON strands(span_id);
`);

const local = await pool.query(`
  SELECT DISTINCT (properties->>'spanid')::int AS span_id
  FROM features
  WHERE x_type = 'cab' AND (properties->>'spanid') ~ '^[0-9]+$'
`);
const wanted = new Set(local.rows.map((row) => row.span_id));
const done = await pool.query("SELECT span_id FROM span_details");
for (const row of done.rows) wanted.delete(row.span_id);
const first = new Set([156, 157, 893, 895, 896, 899, 900, 903, 904, 905, 908, 909, 911]);
const spanIds = [...wanted].sort((a, b) => Number(first.has(b)) - Number(first.has(a)) || a - b);
console.log(`spans to read: ${spanIds.length}`);

async function saveSpan(spanId) {
  const [spanRows, strands, length] = await Promise.all([
    read("/web9/Ws/search", "POST", {
      cmd: "get",
      limit: 5,
      offset: 0,
      searchLogic: "AND",
      search: [{ field: "spanid", type: "text", operator: "is", value: String(spanId), values: [String(spanId)] }],
      networkId: 1,
      multiple: false,
      xType: "span"
    }),
    read(`/web9/Ws/getStrandList/1/span/${spanId}`),
    read(`/web9/Ws/getSpanlength/1/span/${spanId}`)
  ]);
  const properties = (spanRows.results || []).find((row) => Number(row.spanid) === spanId) || { spanid: spanId };
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO span_details (span_id, properties, length_detail, fetched_at)
       VALUES ($1, $2::jsonb, $3::jsonb, now())
       ON CONFLICT (span_id) DO UPDATE
       SET properties = EXCLUDED.properties, length_detail = EXCLUDED.length_detail, fetched_at = now()`,
      [spanId, JSON.stringify(properties), JSON.stringify(slimLength(length))]
    );
    await client.query("DELETE FROM strands WHERE span_id = $1", [spanId]);
    for (const strand of strands || []) {
      await client.query(
        "INSERT INTO strands (strand_id, span_id, num, properties) VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (strand_id) DO UPDATE SET span_id = EXCLUDED.span_id, num = EXCLUDED.num, properties = EXCLUDED.properties",
        [strand.xId, spanId, strand.xNum ?? null, JSON.stringify(strand)]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return (strands || []).length;
}

let cursor = 0;
let finished = 0;
let failed = 0;
const failures = [];
async function worker() {
  while (cursor < spanIds.length) {
    const spanId = spanIds[cursor];
    cursor += 1;
    try {
      await saveSpan(spanId);
      finished += 1;
      if (finished % 100 === 0) console.log(`saved ${finished}/${spanIds.length}`);
    } catch (error) {
      failed += 1;
      failures.push({ spanId, error: error.message });
      if (failures.length <= 8) console.log("fail", spanId, error.message);
    }
  }
}
await Promise.all(Array.from({ length: 6 }, () => worker()));
fs.mkdirSync("data/cab-read", { recursive: true });
fs.writeFileSync("data/cab-read/span-failures.json", JSON.stringify(failures, null, 2));
const counts = await pool.query("SELECT (SELECT count(*) FROM span_details) AS spans, (SELECT count(*) FROM strands) AS strands");
console.log("done", counts.rows[0], "failed", failed);
await pool.end();
