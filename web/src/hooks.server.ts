import { timingSafeEqual } from 'node:crypto';
import { json } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';

export const handle: Handle = async ({ event, resolve }) => {
  if (!event.route.id?.startsWith('/api/')) return resolve(event);

  event.setHeaders({ 'cache-control': 'no-store' });
  const token = process.env.HOURS_TOKEN;
  if (!token || !/^[!-~]+$/.test(token)) {
    return json({ error: 'Journal access is not configured' }, { status: 503 });
  }
  const expected = Buffer.from(`Bearer ${token}`);
  const supplied = Buffer.from(event.request.headers.get('authorization') ?? '');
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return json({ error: 'Invalid or missing token' }, { status: 401 });
  }
  return resolve(event);
};
