import './app.css';
import license from '@fontsource-variable/geist/LICENSE?raw';
import { mount, unmount } from 'svelte';
import Result from './lib/Result.svelte';

document.body.append(document.createComment(license));
const app = mount(Result, { target: document.body });
const send = (message: object) => parent.postMessage({ jsonrpc: '2.0', ...message }, '*');
const resize = new ResizeObserver(() =>
  send({
    method: 'ui/notifications/size-changed',
    params: { height: document.body.offsetHeight },
  }),
);

function applyTheme(theme: unknown) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
}

const timeout = setTimeout(() => app.show(null), 30000);
addEventListener('message', function receive({ source, data }) {
  if (source !== parent || data?.jsonrpc !== '2.0') return;
  if (!data.method && data.id === 1) {
    clearTimeout(timeout);
    if (!data.result) return app.show(null);
    applyTheme(data.result.hostContext?.theme);
    send({ method: 'ui/notifications/initialized', params: {} });
    resize.observe(document.body);
  }
  if (data.method === 'ui/notifications/host-context-changed') applyTheme(data.params?.theme);
  if (data.method === 'ui/notifications/tool-result') {
    const result = data.params;
    app.show(result?.isError ? null : result?.structuredContent, result?._meta);
  }
  if (data.method === 'ui/resource-teardown') {
    clearTimeout(timeout);
    removeEventListener('message', receive);
    resize.disconnect();
    unmount(app);
    send({ id: data.id, result: {} });
  }
});
send({
  id: 1,
  method: 'ui/initialize',
  params: {
    appInfo: { name: 'Hours', version: '0.1.0' },
    appCapabilities: {},
    protocolVersion: '2026-01-26',
  },
});
