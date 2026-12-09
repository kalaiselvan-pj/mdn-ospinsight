import { pool } from "../server/db.js";
import { seedBackendSettings } from "../server/seed-backend.js";

await seedBackendSettings();
await pool.end();
