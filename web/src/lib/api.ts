import { datesFor, iso, type RecordDay } from './journal';

async function request(token: string, path: string, body?: Pick<RecordDay, 'markdown' | 'revision'>) {
  const response = await fetch('/api/days' + path, {
    method: body ? 'PUT' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) throw new Error('Check your access token and try again.');
  const data = await response.json();
  if (!response.ok && response.status !== 409) throw new Error(data.error || 'Journal unavailable');
  return { data, conflict: response.status === 409 };
}

export async function read(token: string, date: Date): Promise<Record<string, RecordDay>> {
  // Include the entire selected week even when it crosses a month boundary.
  const dates = [...datesFor(date, 'month'), ...datesFor(date, 'week')].map(iso).sort();
  const { data } = await request(token, `?from=${dates[0]}&to=${dates.at(-1)}`);
  return Object.fromEntries(data.days.map((record: RecordDay) => [record.date, record]));
}

export function write(token: string, day: RecordDay, markdown: string) {
  return request(token, '/' + day.date, { revision: day.revision, markdown });
}

// Native EventSource cannot send the bearer header. Never put credentials in a URL.
export async function subscribe(
  token: string,
  signal: AbortSignal,
  refresh: () => Promise<void>,
  status: (live: boolean) => void,
) {
  while (!signal.aborted) {
    try {
      const response = await fetch('/api/events', {
        signal,
        headers: { Authorization: `Bearer ${token}` },
      });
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
    } catch {
      // The first event on reconnect also refreshes any missed edits.
    }
    if (signal.aborted) return;
    status(false);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}
