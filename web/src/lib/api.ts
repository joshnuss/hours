import { datesFor, iso, type RecordDay } from './journal';

export class SessionExpired extends Error {}

async function request(path: string, body?: Pick<RecordDay, 'markdown' | 'revision'>) {
  const response = await fetch('/api/days' + path, {
    method: body ? 'PUT' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) throw new SessionExpired('Sign in again to continue.');
  const data = await response.json();
  if (!response.ok && response.status !== 409) throw new Error(data.error || 'Journal unavailable');
  return { data, conflict: response.status === 409 };
}

export function bounds(date: Date) {
  // Include the entire selected week even when it crosses a month boundary.
  const dates = [...datesFor(date, 'month'), ...datesFor(date, 'week')].map(iso).sort();
  return { start: dates[0], end: dates.at(-1)! };
}

export async function read(date: Date): Promise<Record<string, RecordDay>> {
  const { start, end } = bounds(date);
  const { data } = await request(`?from=${start}&to=${end}`);
  return Object.fromEntries(data.days.map((record: RecordDay) => [record.date, record]));
}

export function write(day: RecordDay, markdown: string) {
  return request('/' + day.date, { revision: day.revision, markdown });
}

export async function subscribe(
  signal: AbortSignal,
  refresh: () => Promise<void>,
  status: (live: boolean) => void,
  expired: () => void,
) {
  while (!signal.aborted) {
    try {
      const response = await fetch('/api/events', { signal });
      if (response.status === 401) return expired();
      if (!response.ok || !response.body) throw new Error('Stream unavailable');
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      try {
        while (!signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          const events = (buffer + value).split('\n\n');
          buffer = events.pop()!;
          if (events.includes('data: refresh')) {
            await refresh();
            if (!signal.aborted) status(true);
          }
        }
      } finally {
        await reader.cancel();
      }
    } catch (error) {
      if (error instanceof SessionExpired) return expired();
      // The first event on reconnect also refreshes any missed edits.
    }
    if (signal.aborted) return;
    status(false);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}
