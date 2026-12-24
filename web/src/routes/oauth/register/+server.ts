import { json } from '@sveltejs/kit';
import { register } from '#lib/server/oauth.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
  const client = register(await request.json().catch(() => null));
  return client
    ? json(client, { status: 201 })
    : json({ error: 'invalid_client_metadata' }, { status: 400 });
};
