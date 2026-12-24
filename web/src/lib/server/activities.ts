import { z } from 'zod';
import { minutes } from '../journal.js';
import { readDay, readRange, saveDay, validDate } from './journal.js';

export const date = z.string().refine(validDate, 'Expected YYYY-MM-DD');
const revision = z.int().nonnegative();
const id = z
  .string()
  .min(1)
  .describe('Activity ID from this revision. Refresh IDs after every write.');
const activity = z
  .string()
  .trim()
  .min(1)
  .refine(
    (s) => s.isWellFormed() && !/[\x00-\x08\x0a-\x1f\x85\u2028\u2029]/.test(s),
    'Expected one line',
  );
const duration = z
  .string()
  .refine((s) => Number.isFinite(minutes(s)), 'Expected 1h30m, 45m or decimal hours');
export const daySchema = z.object({
  date,
  revision,
  entries: z.array(
    z.object({ id, activity: z.string(), duration: z.string(), minutes: z.number() }),
  ),
  total: z.number().describe('Total minutes'),
  invalid: z.int().describe('First invalid desktop line, or zero if valid'),
});
export type RecordDay = z.infer<typeof daySchema>;
export const inputs = {
  add: z.strictObject({ date, revision, activity, duration }),
  edit: z.strictObject({
    date,
    revision,
    id,
    activity: activity.optional(),
    duration: duration.optional(),
  }),
  remove: z.strictObject({ date, revision, id }),
  move: z.strictObject({
    date,
    revision,
    id,
    to: z.int().nonnegative().describe('Zero-based final position'),
  }),
};
export const mutation = z.discriminatedUnion('op', [
  inputs.add.extend({ op: z.literal('add') }),
  inputs.edit.extend({ op: z.literal('edit') }),
  inputs.remove.extend({ op: z.literal('remove') }),
  inputs.move.extend({ op: z.literal('move') }),
]);
type Mutation = z.infer<typeof mutation>;
export type Change = {
  [K in Mutation['op']]: Omit<Extract<Mutation, { op: K }>, 'date' | 'revision'>;
}[Mutation['op']];

function parse({ date, revision, markdown }: ReturnType<typeof readDay>) {
  const lines = markdown.split(/(?<=\n)|(?<=\r)(?!\n)/);
  const slots: number[] = [];
  const day: RecordDay = { date, revision, entries: [], invalid: 0, total: 0 };
  for (const [line, text] of lines.entries()) {
    if (!text.trim() || text.trimStart().startsWith('#')) continue;
    const parts = /^-\s+(\S+)\s+(.+)$/.exec(text.trim());
    const value = parts ? minutes(parts[1]) : NaN;
    if (!parts || !Number.isFinite(day.total + value)) {
      day.invalid = line + 1;
      break;
    }
    // Revisions are unique across the journal. Identical rows still get distinct IDs.
    const id = `${revision}:${slots.length}`;
    slots.push(line);
    day.entries.push({ id, duration: parts[1], activity: parts[2], minutes: value });
    day.total += value;
  }
  return { day, lines, slots };
}

export function activities(date: string) {
  return parse(readDay(date)).day;
}

export function range(start: string, end: string) {
  return { days: readRange(start, end).map((record) => parse(record).day) };
}

export class InvalidChange extends Error {}

export function applyChange(change: Mutation) {
  const { date, revision } = change;
  const record = readDay(date);
  const { day, lines, slots } = parse(record);
  if (revision !== day.revision) return { result: { ...day, conflict: true } };
  if (day.invalid) throw new InvalidChange(`Correct line ${day.invalid} on desktop first.`);
  const index =
    change.op === 'add' ? slots.length : day.entries.findIndex((entry) => entry.id === change.id);
  if (index < 0) return { result: { ...day, conflict: true } };
  if (change.op === 'add') {
    const nl = record.markdown.match(/\r\n|[\r\n]/)?.[0] ?? '\n';
    if (record.markdown && !/[\r\n]$/.test(record.markdown)) lines.push(nl);
    lines.push(`- ${change.duration} ${change.activity}${nl}`);
  } else {
    const line = slots[index];
    if (change.op === 'remove') lines.splice(line, 1);
    else if (change.op === 'edit') {
      if (!change.activity && !change.duration)
        throw new InvalidChange('Supply activity or duration.');
      lines[line] = lines[line].replace(
        /^(\s*-\s+)(\S+)(\s+)(.+?)(\s*)$/,
        (_, prefix, duration, gap, activity, suffix) =>
          prefix + (change.duration ?? duration) + gap + (change.activity ?? activity) + suffix,
      );
    } else {
      if (change.to >= slots.length) throw new InvalidChange('Position outside this day.');
      // Line endings and intervening notes stay in their original slots.
      const rows = slots.map((i) => lines[i].replace(/[\r\n]+$/, ''));
      rows.splice(change.to, 0, rows.splice(index, 1)[0]);
      for (const [i, slot] of slots.entries())
        lines[slot] = lines[slot].replace(/^[^\r\n]*/, () => rows[i]);
    }
  }
  const markdown = lines.join('');
  if (Buffer.byteLength(JSON.stringify({ markdown, revision })) > 4 * 1024 * 1024)
    throw new InvalidChange('Day too large');
  const result = saveDay(date, markdown, revision);
  return {
    result: { ...parse(result.day).day, conflict: result.conflict },
    index,
    previous: day.entries[index],
  };
}
