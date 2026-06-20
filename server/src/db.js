import fs from "node:fs";
import path from "node:path";
import sqlite3 from "sqlite3";
import { open } from "sqlite";
import { schema } from "./schema.js";

const dbPath = process.env.PINKI_DB_PATH
  ? path.resolve(process.env.PINKI_DB_PATH)
  : path.join(path.resolve("data"), "pinki.sqlite");
const dataDir = path.dirname(dbPath);

let db;

export async function getDb() {
  if (db) return db;
  fs.mkdirSync(dataDir, { recursive: true });
  db = await open({ filename: dbPath, driver: sqlite3.Database });
  await db.exec("PRAGMA busy_timeout = 10000");
  await db.exec("PRAGMA foreign_keys = ON");
  await db.exec(schema);
  await ensureColumns(db);
  return db;
}

export async function initDb() {
  const database = await getDb();
  await database.exec(schema);
  await ensureColumns(database);
  return dbPath;
}

async function ensureColumns(database) {
  const playerColumns = await database.all("PRAGMA table_info(players)");
  if (!playerColumns.some((column) => column.name === "type")) {
    await database.exec("ALTER TABLE players ADD COLUMN type TEXT NOT NULL DEFAULT 'human'");
  }
}
