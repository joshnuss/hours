import './app.css';
import license from '@fontsource-variable/geist/LICENSE?raw';
import { mount, unmount } from 'svelte';
import Dashboard from './lib/Dashboard.svelte';
import { bounds, SessionExpired, type subscribe } from './lib/api';
import type { RecordDay } from './lib/journal';

document.body.append(document.createComment(license));
const send = (message: object) => parent.postMessage({ jsonrpc: '2.0', ...message }, '*');
let id = 0;
type ResponseMessage = {
  result?: { structuredContent?: unknown; isError?: boolean };
  error?: { message: string };
};
const pending = new Map<number, (response: ResponseMessage) => void>();

function request(method: string, params: object) {
  return new Promise<ResponseMessage>((resolve, reject) => {
    const key = ++id;
    const timeout = setTimeout(() => {
      pending.delete(key);
      reject(new Error('Hours did not respond. Try again.'));
    }, 30000);
    pending.set(key, (response) => {
      clearTimeout(timeout);
      pending.delete(key);
      resolve(response);
    });
    send({ id: key, method, params });
  });
}

async function call<T>(name: string, args: object): Promise<T> {
  const { result, error } = await request('tools/call', { name, arguments: args });
  if (/401|unauthorized|revoked/i.test(error?.message ?? ''))
    throw new SessionExpired('Reconnect Hours to continue.');
  if (!result?.structuredContent || result.isError)
    throw new Error('Could not access Hours. Check your connection.');
  return result.structuredContent as T;
}

// MCP Apps hosts relay individual tool results, not an open SSE response.
// Re-arm after each event or heartbeat; never put a bearer token in the frame.
const watch: typeof subscribe = async (signal, refresh, status, expired) => {
  let after = -1;
  while (!signal.aborted) {
    try {
      const event = await call<{ revision: number; expired?: boolean }>('hours_watch', { after });
      if (signal.aborted) return;
      if (event.expired) return expired();
      if (event.revision !== after) await refresh();
      after = event.revision;
      if (!signal.aborted) status(true);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof SessionExpired) return expired();
      status(false);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
};

const dashboard = mount(Dashboard, {
  target: document.body,
  props: {
    journal: {
      subscribe: watch,
      async read(date) {
        const { days } = await call<{ days: RecordDay[] }>('hours_range', bounds(date));
        return Object.fromEntries(days.map((day) => [day.date, day]));
      },
      async write({ date, revision }, markdown) {
        const data = await call<RecordDay & { conflict?: boolean }>('hours_save', {
          date,
          revision,
          markdown,
        });
        return { data, conflict: !!data.conflict };
      },
    },
  },
});

const resize = new ResizeObserver(() =>
  send({
    method: 'ui/notifications/size-changed',
    params: { height: document.body.offsetHeight },
  }),
);
let opened = false;
addEventListener('message', ({ source, data }) => {
  if (source !== parent || data?.jsonrpc !== '2.0') return;
  if (!data.method) pending.get(data.id)?.(data);
  if (data.method === 'ui/resource-teardown') {
    resize.disconnect();
    unmount(dashboard);
    send({ id: data.id, result: {} });
  }
  if (data.method !== 'ui/notifications/tool-result' || opened) return;
  opened = true;
  dashboard.run(async () => {
    const date = data.params?.structuredContent?.date;
    if (!date || data.params.isError)
      throw new Error('Could not open Hours. Reconnect and try again.');
    await dashboard.openJournal(new Date(`${date}T12:00:00`));
  });
});
dashboard.run(async () => {
  const { result } = await request('ui/initialize', {
    appInfo: { name: 'Hours', version: '0.1.0' },
    appCapabilities: {},
    protocolVersion: '2026-01-26',
  });
  if (!result) throw new Error('Could not connect to the MCP host.');
  send({ method: 'ui/notifications/initialized', params: {} });
  resize.observe(document.body);
});
