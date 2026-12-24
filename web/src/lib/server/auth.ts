import { createHash, randomBytes } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { db } from './database.js';

export const secret = () => randomBytes(32).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const sessionSeconds = 30 * 24 * 3600;

export function cookieName(url: URL, name: string) {
  return `${url.protocol === 'https:' ? '__Host-' : ''}hours_${name}`;
}

export function cookieOptions(url: URL, maxAge: number) {
  return {
    path: '/',
    httpOnly: true,
    secure: url.protocol === 'https:',
    sameSite: 'strict' as const,
    maxAge,
  };
}

export function session(event: RequestEvent) {
  const value = event.cookies.get(cookieName(event.url, 'session'));
  return (
    value &&
    db()
      .prepare('SELECT 1 FROM sessions WHERE digest = ? AND expires > ?')
      .get(digest(value), Date.now())
  );
}

export function logout({ cookies, url }: RequestEvent) {
  const name = cookieName(url, 'session');
  const value = cookies.get(name);
  if (value) db().prepare('DELETE FROM sessions WHERE digest = ?').run(digest(value));
  cookies.delete(name, cookieOptions(url, 0));
}

export function signIn(event: RequestEvent) {
  logout(event);
  const token = secret();
  db().prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
  db()
    .prepare('INSERT INTO sessions VALUES (?, ?)')
    .run(digest(token), Date.now() + sessionSeconds * 1000);
  event.cookies.set(cookieName(event.url, 'session'), token, cookieOptions(event.url, sessionSeconds));
}

export function deviceId(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer ([\w-]{43})$/)?.[1];
  if (!token) return;
  return db().prepare('SELECT id FROM devices WHERE digest = ?').get(digest(token))?.id as
    string | undefined;
}

export function authorized(event: RequestEvent) {
  return event.request.headers.has('authorization') ? !!deviceId(event.request) : !!session(event);
}
