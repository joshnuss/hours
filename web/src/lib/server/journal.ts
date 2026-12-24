import { db } from './database.js';

export function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return false;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date);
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

export function latestRevision() {
  return db().prepare('SELECT coalesce(max(revision), 0) AS revision FROM edits').get()!
    .revision as number;
}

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
