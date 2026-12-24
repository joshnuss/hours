import { authorized } from '#lib/server/auth.js';
import { json } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';

export const handle: Handle = async ({ event, resolve }) => {
  if (!event.route.id?.startsWith('/api/')) return resolve(event);

  event.setHeaders({ 'cache-control': 'no-store' });
  const { request, url } = event;
  const origin = request.headers.get('origin');
  const local = url.protocol === 'http:' && url.hostname === 'localhost';
  if (!local && (url.protocol !== 'https:' || url.origin !== process.env.ORIGIN)) {
    return json({ error: 'Use localhost or configure the HTTPS ORIGIN' }, { status: 403 });
  }
  const mutation = !['GET', 'HEAD'].includes(request.method);
  const cli = event.route.id.startsWith('/api/auth/')
    ? ['device/start', 'device/poll', 'device/logout'].includes(event.params.action ?? '')
    : request.headers.has('authorization');
  if ((origin && origin !== url.origin) || (mutation && !cli && origin !== url.origin)) {
    return json({ error: 'Invalid request origin' }, { status: 403 });
  }
  if (!event.route.id.startsWith('/api/auth/') && !authorized(event)) {
    return json({ error: 'Sign in to Hours' }, { status: 401 });
  }
  return resolve(event);
};
