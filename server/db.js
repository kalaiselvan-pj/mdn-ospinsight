import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";
import { defaultPermissions } from "./access.js";
import { seedIspFieldDefs } from "./isp.js";

dotenv.config();

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function ensureSchema() {
  const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  await pool.query(sql);
  await pool.query(`
    UPDATE features
    SET style = jsonb_build_object('kind', 'point', 'fill', '#FFFF00', 'stroke', '#000000', 'weight', 1)
    WHERE x_type = 'sp'
      AND (style->>'fill' IS NULL OR lower(style->>'fill') NOT IN ('#ffff00', '#ffe14d'))
  `);
  await seedIspFieldDefs(pool);
}

export async function seedNetwork() {
  const existing = await pool.query("SELECT id FROM networks LIMIT 1");
  if (existing.rowCount) return;
  await pool.query(
    `INSERT INTO networks (name, designation, version, boundary)
     VALUES ('GPON', 'Production', '8.5.0.22', $1::jsonb)`,
    [JSON.stringify({
      type: "Polygon",
      coordinates: [[[73.50, 4.16], [73.58, 4.16], [73.58, 4.23], [73.50, 4.23], [73.50, 4.16]]]
    })]
  );
}

export async function ensureAccess() {
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'medianet_edit'");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions jsonb NOT NULL DEFAULT '{}'::jsonb");
  const existing = await pool.query("SELECT id, username, role, permissions FROM users");
  for (const user of existing.rows) {
    const empty = !user.permissions || Object.keys(user.permissions).length === 0;
    if (!empty) continue;
    const role = user.username === (process.env.ADMIN_USER || "Admin") ? "admin" : (user.role || "medianet_edit");
    await pool.query(
      "UPDATE users SET role = $2, permissions = $3::jsonb WHERE id = $1",
      [user.id, role, JSON.stringify(defaultPermissions(role))]
    );
  }
}

export async function seedUser() {
  const username = process.env.SEED_USER || "Medianet_Edit";
  const password = process.env.SEED_PASSWORD || "";
  if (!password) return;
  const existing = await pool.query("SELECT id FROM users WHERE username = $1", [username]);
  if (existing.rowCount) return;
  const passwordHash = await bcrypt.hash(password, 10);
  const role = "medianet_edit";
  await pool.query(
    `INSERT INTO users (username, display_name, password_hash, role, active, permissions)
     VALUES ($1, $2, $3, $4, true, $5::jsonb)`,
    [username, username, passwordHash, role, JSON.stringify(defaultPermissions(role))]
  );
}

export async function seedAdmin() {
  const username = process.env.ADMIN_USER || "Admin";
  const password = process.env.ADMIN_PASSWORD || "";
  if (!password) return;
  const passwordHash = await bcrypt.hash(password, 10);
  const permissions = JSON.stringify(defaultPermissions("admin"));
  const named = await pool.query("SELECT id FROM users WHERE username = $1", [username]);
  if (named.rowCount) {
    await pool.query(
      `UPDATE users
       SET password_hash = $2, role = 'admin', active = true, permissions = $3::jsonb
       WHERE id = $1`,
      [named.rows[0].id, passwordHash, permissions]
    );
    return;
  }
  const previous = await pool.query("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");
  if (previous.rowCount) {
    await pool.query(
      `UPDATE users
       SET username = $2, display_name = 'Administrator', password_hash = $3, role = 'admin', active = true, permissions = $4::jsonb
       WHERE id = $1`,
      [previous.rows[0].id, username, passwordHash, permissions]
    );
    return;
  }
  await pool.query(
    `INSERT INTO users (username, display_name, email, password_hash, role, active, permissions)
     VALUES ($1, 'Administrator', '', $2, 'admin', true, $3::jsonb)`,
    [username, passwordHash, permissions]
  );
}

export async function logAction(username, action, detail = {}) {
  await pool.query(
    "INSERT INTO audit_log (username, action, detail) VALUES ($1, $2, $3::jsonb)",
    [username || "", action, JSON.stringify(detail)]
  );
}
