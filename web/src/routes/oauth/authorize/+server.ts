import { json, redirect } from '@sveltejs/kit';
import { authorize } from '#lib/server/oauth.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => {
  const params = url.searchParams;
  if (new Set(params.keys()).size !== params.size)
    return json({ error: 'invalid_request' }, { status: 400 });
  const id = authorize(params, `${url.origin}/mcp`);
  if (!id) return json({ error: 'invalid_request' }, { status: 400 });
  redirect(303, `/connect?request=${id}`);
};
