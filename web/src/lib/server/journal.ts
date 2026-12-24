import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return false;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date);
}

let database: DatabaseSync;

function db() {
  if (database) return database;
  const path = process.env.HOURS_DB || join(homedir(), '.local/share/hours/journal.sqlite3');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const connection = new DatabaseSync(path);
  connection.exec(`
    CREATE TABLE IF NOT EXISTS edits (
      revision INTEGER PRIMARY KEY, date TEXT NOT NULL, markdown TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS by_date ON edits(date);
  `);
  database = connection;
  return database;
}

export function readDay(date: string) {
  return (
    db().prepare('SELECT * FROM edits WHERE date = ? ORDER BY revision DESC LIMIT 1').get(date) ?? {
      date,
      markdown: '',
      revision: 0,
    }
  );
}

export function readRange(from: string, to: string) {
  return db()
    .prepare(
      `
    SELECT * FROM edits WHERE revision IN (
      SELECT max(revision) FROM edits WHERE date BETWEEN ? AND ? GROUP BY date
    ) ORDER BY date
  `,
    )
    .all(from, to);
}

const listeners = new Set<() => void>();

export function onChange(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function saveDay(date: string, markdown: string, revision: number) {
  // Compare and append in one SQLite statement, including the first write to a day.
  const result = db()
    .prepare(
      `
    INSERT INTO edits(date, markdown)
    SELECT ?, ? WHERE ? = (SELECT coalesce(max(revision), 0) FROM edits WHERE date = ?)
  `,
    )
    .run(date, markdown, revision, date);
  if (!result.changes) return { conflict: true, day: readDay(date) };
  for (const notify of listeners) notify();
  return { conflict: false, day: { date, markdown, revision: result.lastInsertRowid } };
}
