import type { Change, RecordDay } from './server/activities';

export type Period = 'day' | 'week' | 'month';
export type { Change, RecordDay };
export type Entry = RecordDay['entries'][number];
export type Day = RecordDay & { local: Date };

export const iso = (day: Date) => day.toLocaleDateString('sv-SE');
const offset = (day: Date, n: number) =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate() + n);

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
  const format = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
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

function timeParts(value: number) {
  // Match Python's tie-to-even rounding for fractional minutes.
  const rounded = value % 2 === 0.5 ? Math.floor(value) : Math.round(value);
  return { hours: Math.floor(rounded / 60), rest: rounded % 60 };
}

export function chatTime(value: number) {
  const { hours, rest } = timeParts(value);
  return hours ? `${hours}h ${String(rest).padStart(2, '0')}m` : `${rest}m`;
}

export function time(value: number, compact = false) {
  const { hours, rest } = timeParts(value);
  if (compact) return `${hours}:${String(rest).padStart(2, '0')}`;
  return [hours && `${hours}h`, rest && `${rest}m`].filter(Boolean).join(' ') || '0m';
}

export function localDay(local: Date, record?: RecordDay): Day {
  return {
    local,
    ...(record ?? { date: iso(local), revision: 0, entries: [], invalid: 0, total: 0 }),
  };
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
