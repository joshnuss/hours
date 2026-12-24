import { createHash } from 'node:crypto';
import { z } from 'zod';
import { digest, secret } from './auth.js';
import { db } from './database.js';

export const scope = 'hours:journal';
const lifetime = 30 * 86400000;
const callback = z
  .string()
  .max(2048)
  .refine((value) => {
    if (!URL.canParse(value) || /[\s\\#]/.test(value)) return false;
    const url = new URL(value);
    if (
      url.username ||
      url.password ||
      ['code', 'state', 'error', 'iss'].some((k) => url.searchParams.has(k))
    )
      return false;
    return (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    );
  });
const registration = z.object({
  client_name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
    .default('Unnamed assistant'),
  redirect_uris: z.array(callback).min(1).max(10),
  token_endpoint_auth_method: z.literal('none').default('none'),
  scope: z.literal(scope).optional(),
});

export function register(input: unknown) {
  const parsed = registration.safeParse(input);
  if (!parsed.success) return;
  const client_id = secret();
  const { client_name, redirect_uris } = parsed.data;
  db()
    .prepare(
      'DELETE FROM clients WHERE registered < ? AND id NOT IN (SELECT client FROM assistants)',
    )
    .run(Date.now() - lifetime);
  const result = db()
    .prepare('INSERT INTO clients SELECT ?, ?, ?, ? WHERE (SELECT count(*) FROM clients) < 1024')
    .run(client_id, client_name, JSON.stringify(redirect_uris), Date.now());
  if (result.changes)
    return {
      ...parsed.data,
      client_id,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    };
}

type Grant = {
  client: string;
  name: string;
  redirectUri: string;
  resource: string;
  challenge: string;
  state: string | null;
  expires: number;
};
const requests = new Map<string, Grant>();
const codes = new Map<string, Grant>();

export function authorize(params: URLSearchParams, resource: string) {
  const client = params.get('client_id') ?? '';
  const redirectUri = params.get('redirect_uri') ?? '';
  const challenge = params.get('code_challenge') ?? '';
  if (
    params.get('response_type') !== 'code' ||
    params.get('code_challenge_method') !== 'S256' ||
    !/^[\w-]{43}$/.test(challenge) ||
    (params.get('scope') ?? scope) !== scope ||
    params.get('resource') !== resource ||
    params.has('request_uri')
  )
    return;
  const row = db().prepare('SELECT * FROM clients WHERE id = ?').get(client);
  if (!row || !JSON.parse(String(row.callbacks)).includes(redirectUri)) return;
  for (const store of [requests, codes])
    for (const [key, value] of store) if (value.expires <= Date.now()) store.delete(key);
  if (requests.size + codes.size >= 256) return;
  const id = secret();
  requests.set(id, {
    client,
    name: String(row.name),
    redirectUri,
    resource,
    challenge,
    state: params.get('state'),
    expires: Date.now() + 300000,
  });
  return id;
}

export function assistantRequest(id: string) {
  const grant = requests.get(id);
  if (grant && grant.expires > Date.now())
    return { name: grant.name, redirectUri: grant.redirectUri, scope };
}

export function decide(id: string, approve: boolean) {
  const grant = requests.get(id);
  requests.delete(id);
  if (!grant || grant.expires <= Date.now()) return;
  const url = new URL(grant.redirectUri);
  if (approve) {
    const code = secret();
    codes.set(digest(code), { ...grant, expires: Date.now() + 60000 });
    url.searchParams.set('code', code);
  } else url.searchParams.set('error', 'access_denied');
  if (grant.state !== null) url.searchParams.set('state', grant.state);
  url.searchParams.set('iss', new URL(grant.resource).origin);
  return url.href;
}

export function exchange(params: URLSearchParams, resource: string) {
  const client = params.get('client_id') ?? '';
  if ((params.get('resource') ?? resource) !== resource || (params.get('scope') ?? scope) !== scope)
    return;
  const access_token = secret(),
    refresh_token = secret(),
    expires_in = 3600;
  const now = Date.now();
  const credentials = [
    digest(access_token),
    now + expires_in * 1000,
    digest(refresh_token),
  ] as const;
  const sql = db();
  sql.prepare('DELETE FROM assistants WHERE deadline <= ?').run(now);
  if (params.get('grant_type') === 'authorization_code') {
    const key = digest(params.get('code') ?? '');
    const grant = codes.get(key);
    codes.delete(key);
    const verifier = params.get('code_verifier') ?? '';
    if (
      !grant ||
      grant.expires <= now ||
      grant.resource !== resource ||
      grant.client !== client ||
      grant.redirectUri !== params.get('redirect_uri') ||
      !/^[\w.~-]{43,128}$/.test(verifier) ||
      createHash('sha256').update(verifier).digest('base64url') !== grant.challenge
    )
      return;
    sql
      .prepare('INSERT INTO assistants VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(
        secret(),
        client,
        grant.name,
        grant.redirectUri,
        now,
        resource,
        ...credentials,
        now + lifetime,
      );
  } else if (params.get('grant_type') === 'refresh_token') {
    const old = digest(params.get('refresh_token') ?? '');
    // Reuse means two parties held the same refresh token. Revoke the whole grant.
    sql.exec('BEGIN IMMEDIATE');
    try {
      sql
        .prepare(
          'DELETE FROM assistants WHERE client=? AND id IN (SELECT assistant FROM used_refresh WHERE digest=?)',
        )
        .run(client, old);
      const row = sql
        .prepare(
          'UPDATE assistants SET access=?, expires=min(?,deadline), refresh=? WHERE client=? AND resource=? AND refresh=? RETURNING id, expires',
        )
        .get(...credentials, client, resource, old);
      if (row) sql.prepare('INSERT INTO used_refresh VALUES (?,?)').run(old, row.id);
      sql.exec('COMMIT');
      if (!row) return;
      return {
        access_token,
        refresh_token,
        expires_in: Math.floor((Number(row.expires) - now) / 1000),
        scope,
        token_type: 'Bearer',
      };
    } catch (error) {
      sql.exec('ROLLBACK');
      throw error;
    }
  } else return;
  return { access_token, refresh_token, expires_in, scope, token_type: 'Bearer' };
}

export function assistantAuthorized(request: Request, resource: string) {
  const token = request.headers.get('authorization')?.match(/^Bearer ([\w-]{43})$/i)?.[1];
  return (
    token &&
    db()
      .prepare('SELECT 1 FROM assistants WHERE access=? AND resource=? AND expires>?')
      .get(digest(token), resource, Date.now())
  );
}

export function assistants() {
  return db()
    .prepare(
      'SELECT id,name,redirectUri,createdAt FROM assistants WHERE deadline>? ORDER BY createdAt DESC',
    )
    .all(Date.now());
}

export function disconnect(id: string) {
  db().prepare('DELETE FROM assistants WHERE id=?').run(id);
}
