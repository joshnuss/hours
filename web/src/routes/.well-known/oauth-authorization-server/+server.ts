import { json } from '@sveltejs/kit';
import { scope } from '#lib/server/oauth.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url: { origin } }) =>
  json({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    registration_endpoint: `${origin}/oauth/register`,
    token_endpoint: `${origin}/oauth/token`,
    scopes_supported: [scope],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
  });
