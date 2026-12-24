import { json } from '@sveltejs/kit';
import { scope } from '#lib/server/oauth.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url: { origin } }) =>
  json({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: [scope],
    bearer_methods_supported: ['header'],
  });
