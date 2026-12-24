import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let database: DatabaseSync;

export function db() {
  if (database) return database;
  const path = process.env.HOURS_DB || join(homedir(), '.local/share/hours/journal.sqlite3');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const connection = new DatabaseSync(path);
  connection.exec(`
    CREATE TABLE IF NOT EXISTS edits (
      revision INTEGER PRIMARY KEY, date TEXT NOT NULL, markdown TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS by_date ON edits(date);
    CREATE TABLE IF NOT EXISTS owner (
      singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
      id TEXT NOT NULL, publicKey BLOB NOT NULL, counter INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, createdAt INTEGER NOT NULL, digest TEXT UNIQUE NOT NULL
    );
  `);
  database = connection;
  return database;
}
