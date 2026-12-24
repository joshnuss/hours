import { json } from '@sveltejs/kit';
import { exchange } from '#lib/server/oauth.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url }) => {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
    return json({ error: 'invalid_request' }, { status: 400 });
  const params = new URLSearchParams(await request.text());
  if (new Set(params.keys()).size !== params.size)
    return json({ error: 'invalid_request' }, { status: 400 });
  const tokens = exchange(params, `${url.origin}/mcp`);
  return tokens ? json(tokens) : json({ error: 'invalid_grant' }, { status: 400 });
};
