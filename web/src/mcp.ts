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
  result?: {
    hostContext?: { theme?: 'light' | 'dark' };
    structuredContent?: unknown;
    isError?: boolean;
    content?: { text?: string }[];
  };
  error?: { message: string };
};
const pending = new Map<number, (response: ResponseMessage) => void>();

function applyTheme(theme: unknown) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
}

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
  const message = error?.message ?? (result?.isError ? result.content?.[0]?.text : '');
  if (/\b401\b|unauthorized|revoked/i.test(message ?? ''))
    throw new SessionExpired('Reconnect Hours to continue.');
  if (!result?.structuredContent || result.isError)
    throw new Error('Could not access Hours. Check your connection.');
  return result.structuredContent as T;
}

// The frame has no credentials for the web event stream. Reuse the visible range read.
const poll: typeof subscribe = async (signal, refresh, status, expired) => {
  status(true);
  while (!signal.aborted) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    if (signal.aborted || document.hidden) continue;
    try {
      await refresh();
      if (!signal.aborted) status(true);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof SessionExpired) return expired();
      status(false);
    }
  }
};

const dashboard = mount(Dashboard, {
  target: document.body,
  props: {
    journal: {
      subscribe: poll,
      async read(date) {
        const { days } = await call<{ days: RecordDay[] }>('hours_range', bounds(date));
        return Object.fromEntries(days.map((day) => [day.date, day]));
      },
      async write({ date, revision }, { op, ...fields }) {
        const data = await call<RecordDay & { conflict: boolean }>(`hours_${op}`, {
          date,
          revision,
          ...fields,
        });
        return { data, conflict: data.conflict };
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
  if (data.method === 'ui/notifications/host-context-changed') applyTheme(data.params?.theme);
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
  applyTheme(result.hostContext?.theme);
  send({ method: 'ui/notifications/initialized', params: {} });
  resize.observe(document.body);
});
