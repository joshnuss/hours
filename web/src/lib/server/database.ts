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
    CREATE TABLE IF NOT EXISTS clients (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, callbacks TEXT NOT NULL, registered INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS assistants (
      id TEXT PRIMARY KEY, client TEXT NOT NULL, name TEXT NOT NULL, redirectUri TEXT NOT NULL,
      createdAt INTEGER NOT NULL, resource TEXT NOT NULL, access TEXT UNIQUE NOT NULL,
      expires INTEGER NOT NULL, refresh TEXT UNIQUE NOT NULL, deadline INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS used_refresh (digest TEXT PRIMARY KEY, assistant TEXT NOT NULL
      REFERENCES assistants(id) ON DELETE CASCADE);
  `);
  database = connection;
  return database;
}
