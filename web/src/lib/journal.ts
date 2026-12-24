export type Period = 'day' | 'week' | 'month';
export type RecordDay = { date: string; markdown: string; revision: number };
export type Entry = { line: number; activity: string; duration: string; minutes: number };
export type Day = ReturnType<typeof parseDay>;

export const iso = (day: Date) => day.toLocaleDateString('sv-SE');
const offset = (day: Date, n: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + n);

export function advance(day: Date, period: Period, step: number) {
  if (period !== 'month') return offset(day, step * (period === 'week' ? 7 : 1));
  const end = new Date(day.getFullYear(), day.getMonth() + step + 1, 0);
  end.setDate(Math.min(day.getDate(), end.getDate()));
  return end;
}

export function datesFor(day: Date, period: Period) {
  if (period === 'day') return [day];
  const month = period === 'month';
  const first = offset(day, month ? 1 - day.getDate() : -((day.getDay() + 6) % 7));
  const count = month ? new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate() : 7;
  return Array.from({ length: count }, (_, i) => offset(first, i));
}

export function title(days: Day[], period: Period) {
  const first = days[0].local;
  const format = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  switch (period) {
    case 'month':
      return first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    case 'week':
      return format.formatRange(first, days.at(-1)!.local);
    case 'day':
      return first.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
  }
}

export function minutes(value: string) {
  const parts = /^(?:(\d+(?:\.\d+)?)(?:h|$))?(?:(\d+(?:\.\d+)?)m)?$/.exec(value);
  if (!parts || !value) return NaN;
  return Number(parts[1] ?? 0) * 60 + Number(parts[2] ?? 0);
}

export function time(value: number, compact = false) {
  // Match Python's tie-to-even rounding for fractional minutes.
  const rounded = value % 2 === 0.5 ? Math.floor(value) : Math.round(value);
  const hours = Math.floor(rounded / 60),
    rest = rounded % 60;
  if (compact) return `${hours}:${String(rest).padStart(2, '0')}`;
  return [hours && `${hours}h`, rest && `${rest}m`].filter(Boolean).join(' ') || '0m';
}

export function parseDay(
  local: Date,
  record: RecordDay = { date: iso(local), markdown: '', revision: 0 },
) {
  const lines = record.markdown.split(/(?<=\n)|(?<=\r)(?!\n)/);
  const entries: Entry[] = [];
  let invalid = 0,
    total = 0;
  for (const [line, text] of lines.entries()) {
    if (!text.trim() || text.trimStart().startsWith('#')) continue;
    const parts = /^-\s+(\S+)\s+(.+)$/.exec(text.trim());
    if (!parts || !Number.isFinite(minutes(parts[1]))) {
      invalid = line + 1;
      break;
    }
    const duration = parts[1];
    entries.push({ line, duration, activity: parts[2], minutes: minutes(duration) });
    total += minutes(duration);
  }
  return { ...record, local, entries, lines, invalid, total };
}

export function change(day: Day, entry: Entry | undefined, activity: string, duration: string) {
  const content = `${duration} ${activity}`;
  if (!entry) {
    const nl = day.markdown.match(/\r\n|[\r\n]/)?.[0] ?? '\n';
    const separator = day.markdown && !/[\r\n]$/.test(day.markdown) ? nl : '';
    return `${day.markdown}${separator}- ${content}${nl}`;
  }
  const lines = [...day.lines];
  lines[entry.line] = lines[entry.line].replace(
    /^(\s*-\s+)\S+\s+(.+?)(\s*)$/,
    (_, prefix, __, suffix) => prefix + content + suffix,
  );
  return lines.join('');
}

export function move(day: Day, from: number, to: number) {
  const order = [...day.entries];
  const [entry] = order.splice(from, 1);
  order.splice(to, 0, entry);
  const lines = [...day.lines];
  // Keep each line ending in its original slot, including a missing final newline.
  for (const [i, { line }] of day.entries.entries()) {
    const content = day.lines[order[i].line].replace(/[\r\n]+$/, '');
    lines[line] = lines[line].replace(/^[^\r\n]*/, () => content);
  }
  return lines.join('');
}

export function spreadsheet(days: Day[]) {
  return days
    .flatMap((day) =>
      day.entries.map((entry) => {
        const text = entry.activity.replaceAll('\t', ' ').replace(/^[=+@-]/, "'$&");
        return `${day.local.toLocaleDateString('en-US')}\t\t${Number((entry.minutes / 60).toFixed(6))}\t\t\t\t${text}\n`;
      }),
    )
    .join('');
}
