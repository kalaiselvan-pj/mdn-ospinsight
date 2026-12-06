import "dotenv/config";
import pg from "pg";
import { fetchSpliceDiagram } from "../server/osp-reports.js";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await pool.query(`
  CREATE TABLE IF NOT EXISTS splice_diagrams (
    feature_id integer PRIMARY KEY REFERENCES features(id) ON DELETE CASCADE,
    x_type text NOT NULL,
    source_id integer NOT NULL,
    diagram jsonb NOT NULL,
    fetched_at timestamptz NOT NULL DEFAULT now()
  )
`);

const pending = await pool.query(`
  SELECT id, x_type, source_id, name
  FROM features
  WHERE source_id IS NOT NULL
    AND x_type IN ('sp', 'tp')
    AND NOT EXISTS (SELECT 1 FROM splice_diagrams d WHERE d.feature_id = features.id)
  ORDER BY x_type, id
`);

let saved = 0;
let empty = 0;
let failed = 0;
let cursor = 0;
const rows = pending.rows;
console.log(`Splice diagrams to read: ${rows.length}`);

async function take(row) {
  try {
    const diagram = await fetchSpliceDiagram(row.x_type, row.source_id);
    if (!diagram) {
      failed += 1;
      return;
    }
    if (!diagram.cards?.length) empty += 1;
    await pool.query(
      `INSERT INTO splice_diagrams (feature_id, x_type, source_id, diagram)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (feature_id) DO UPDATE
         SET diagram = EXCLUDED.diagram, fetched_at = now()`,
      [row.id, row.x_type, row.source_id, JSON.stringify(diagram)]
    );
    saved += 1;
  } catch (error) {
    failed += 1;
    console.error(row.x_type, row.source_id, error.message);
  }
}

const workers = Array.from({ length: 6 }, async () => {
  while (cursor < rows.length) {
    const row = rows[cursor];
    cursor += 1;
    await take(row);
    const done = saved + failed;
    if (done % 200 === 0) console.log(`read ${done}/${rows.length} saved ${saved} empty ${empty} failed ${failed}`);
  }
});
await Promise.all(workers);
console.log(`done saved ${saved} empty ${empty} failed ${failed}`);
await pool.end();
