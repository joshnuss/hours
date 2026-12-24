import assert from 'node:assert/strict';
import { test } from 'node:test';

test('startup, passkeys and MCP use the configured origin behind a proxy', async (t) => {
  const origin = 'https://hours.example.ts.net';
  const setupCode = 'test-only-setup-code-for-virtual-passkeys';
  Object.assign(process.env, {
    ORIGIN: origin,
    PORT: '0',
    HOURS_DB: ':memory:',
    HOURS_SETUP_CODE: setupCode,
  });
  const log = t.mock.method(console, 'log');
  await import('./start.mjs');
  const { server } = await import('./build/index.js');
  t.after(() => server.close());
  const output = log.mock.calls.flatMap((call) => call.arguments).join('\n');
  assert.ok(output.includes(`Open Hours: ${origin}\nMCP server: ${origin}/mcp`));

  const backend = `http://127.0.0.1:${server.address().port}`;
  const headers = { 'x-forwarded-host': 'other.example', 'x-forwarded-proto': 'http' };
  const register = (origin) =>
    fetch(`${backend}/api/auth/register/options`, {
      method: 'POST',
      headers: { ...headers, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ setupCode }),
    });
  assert.equal((await register('https://other.example')).status, 403);
  const options = await register(origin);
  assert.equal((await options.json()).rp.id, 'hours.example.ts.net');
  assert.match(options.headers.get('set-cookie'), /^__Host-hours_challenge=.*; Secure/);

  const discovery = await fetch(`${backend}/.well-known/oauth-protected-resource/mcp`, { headers });
  const metadata = await discovery.json();
  assert.equal(metadata.resource, `${origin}/mcp`);
  assert.deepEqual(metadata.authorization_servers, [origin]);
});
