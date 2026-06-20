import fs from "node:fs";
import path from "node:path";

const testDbPath = path.resolve("data", "pinki.test.sqlite");
process.env.PINKI_DB_PATH = testDbPath;
process.env.AI_DELAY_MS = "0";

try {
  fs.rmSync(testDbPath, { force: true });
  fs.rmSync(`${testDbPath}-shm`, { force: true });
  fs.rmSync(`${testDbPath}-wal`, { force: true });
} catch {
  // A clean test database is helpful, but SQLite will create one if removal fails.
}
