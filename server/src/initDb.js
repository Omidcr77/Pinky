import { initDb } from "./db.js";

const dbPath = await initDb();
console.log(`SQLite database initialized at ${dbPath}`);
