import { authorized } from '#lib/server/auth.js';
import { json } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';

let requestNumber = 0;

export const handle: Handle = async (input) => {
  const { event } = input;
  if (event.route.id !== '/mcp') return authorize(input);

  const id = ++requestNumber;
  const started = performance.now();
  const log = (message: string) => console.error(`[mcp http] #${id} ${message}`);
  event.locals.mcpLog = log;
  log(`${event.request.method} start`);
  let outcome = 'error';
  try {
    const response = await authorize(input);
    outcome = `HTTP ${response.status}`;
    return response;
  } finally {
    if (event.request.signal.aborted) outcome = 'aborted';
    log(`${outcome} ${Math.round(performance.now() - started)}ms`);
  }
};

const authorize: Handle = async ({ event, resolve }) => {
  const { request, url } = event;
  const origin = request.headers.get('origin');
  const route = event.route.id ?? '';
  const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  const remote =
    ['/mcp', '/oauth/register', '/oauth/token'].includes(route) ||
    route.startsWith('/.well-known/');
  if (!remote && route !== '/oauth/authorize' && !route.startsWith('/api/')) {
    if (mutation && origin !== url.origin)
      return json({ error: 'Invalid request origin' }, { status: 403 });
    if (url.pathname === '/connect')
      event.setHeaders({ 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' });
    return resolve(event);
  }
  event.setHeaders({ 'cache-control': 'no-store' });
  const local = url.protocol === 'http:' && url.hostname === 'localhost';
  if (!local && (url.protocol !== 'https:' || url.origin !== process.env.ORIGIN)) {
    return json({ error: 'Use localhost or configure the HTTPS ORIGIN' }, { status: 403 });
  }
  if (remote) {
    if (origin && origin !== url.origin) {
      const allowed = process.env.HOURS_MCP_ORIGINS?.split(',').map((s) => s.trim());
      if (origin === 'null' || !allowed?.includes(origin))
        return json({ error: 'Invalid request origin' }, { status: 403 });
      const headers = {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers':
          'Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID',
        'access-control-expose-headers': 'WWW-Authenticate, MCP-Protocol-Version',
      };
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      event.setHeaders(headers);
    }
    return resolve(event);
  }
  if (route === '/oauth/authorize' && !mutation) return resolve(event);
  const cli = route.startsWith('/api/auth/')
    ? ['device/start', 'device/poll', 'device/logout'].includes(event.params.action ?? '')
    : request.headers.has('authorization');
  if ((origin && origin !== url.origin) || (mutation && !cli && origin !== url.origin)) {
    return json({ error: 'Invalid request origin' }, { status: 403 });
  }
  if (!route.startsWith('/api/auth/') && !authorized(event)) {
    return json({ error: 'Sign in to Hours' }, { status: 401 });
  }
  return resolve(event);
};
