import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startJournal } from './fixture.mjs';

test('passkey registration, session and device approval', { timeout: 30000 }, async (t) => {
  const origin = await startJournal(t);
  const api = `${origin}/api`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto(`${api}/auth/status`);
  const post = (path, data = {}) =>
    page.request.post(`${api}/auth/${path}`, { data, headers: { origin } });
  const ceremony = async (action, data) => {
    const options = await post(`${action}/options`, data);
    assert.equal(options.status(), 200, await options.text());
    return page.evaluate(
      async ({ action, options }) => {
        const credential =
          action === 'register'
            ? await navigator.credentials.create({
                publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
              })
            : await navigator.credentials.get({
                publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
              });
        return credential.toJSON();
      },
      { action, options: await options.json() },
    );
  };
  const setupCode = process.env.HOURS_SETUP_CODE;
  delete process.env.HOURS_SETUP_CODE;
  assert.equal((await post('register/options', { setupCode })).status(), 403);
  process.env.HOURS_SETUP_CODE = setupCode;
  assert.equal((await post('register/options', { setupCode: 'wrong' })).status(), 403);
  assert.equal((await post('device/start', { name: 'Laptop' })).status(), 409);
  const registration = await ceremony('register', { setupCode });
  assert.equal((await post('register/verify', { response: registration })).status(), 200);
  assert.equal((await post('register/options', { setupCode })).status(), 409);
  const cookie = (await page.context().cookies()).find((c) => c.name === 'hours_session');
  assert.ok(cookie.httpOnly);
  assert.equal(cookie.sameSite, 'Strict');
  assert.equal((await page.request.get(`${api}/days`)).status(), 200);
  const crossOrigin = await page.request.put(`${api}/days/2028-02-29`, {
    headers: { origin: 'https://example.org' },
    data: { revision: 0, markdown: 'unexpected' },
  });
  assert.equal(crossOrigin.status(), 403);
  assert.equal(
    (
      await page.request.post(`${api}/auth/logout`, {
        headers: { origin: 'https://example.org' },
        data: {},
      })
    ).status(),
    403,
  );
  assert.equal((await post('logout')).status(), 200);
  assert.equal(
    (await fetch(`${api}/days`, { headers: { Cookie: `${cookie.name}=${cookie.value}` } })).status,
    401,
  );
  const response = await ceremony('login', {});
  assert.equal((await post('login/verify', { response })).status(), 200);
  assert.equal((await post('login/verify', { response })).status(), 401);
  const { id, pollSecret } = await (await post('device/start', { name: 'Laptop' })).json();
  assert.equal((await post('device/poll', { id, pollSecret })).status(), 202);
  const assertion = await ceremony('login', { device: id });
  assert.equal((await post('login/verify', { response: assertion })).status(), 401);
  assert.equal((await post('device/poll', { id, pollSecret })).status(), 202);
  const approve = async (device) => {
    const response = await ceremony('login', { device });
    assert.equal((await post('login/verify', { response, device })).status(), 200);
  };
  await approve(id);
  assert.equal((await post('device/poll', { id, pollSecret: 'wrong' })).status(), 404);
  const { token } = await (await post('device/poll', { id, pollSecret })).json();
  assert.equal((await post('device/poll', { id, pollSecret })).status(), 404);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  assert.equal((await fetch(`${api}/auth/devices`, { headers })).status, 401);
  await exerciseJournal(t, api, headers);
  assert.equal((await post('revoke', { id })).status(), 200);
  assert.equal((await fetch(`${api}/days`, { headers })).status, 401);

  const dir = dirname(process.env.HOURS_DB);
  const cli = {
    cwd: '..',
    env: {
      ...process.env,
      HOURS_URL: origin,
      XDG_CONFIG_HOME: dir,
      HOURS_DIR: join(dir, 'desktop'),
      BROWSER: 'true',
    },
  };
  const login = spawn('python3', ['hours.py', 'login'], cli);
  t.after(() => login.kill());
  const exit = once(login, 'exit');
  let output = '';
  for await (const chunk of login.stdout.iterator({ destroyOnReturn: false })) {
    output += chunk;
    if (/matches: \d{6}/.test(output)) break;
  }
  const device = new URL(output.split('\n')[0].slice(5)).searchParams.get('device');
  const { code } = await (await page.request.get(`${api}/auth/device?id=${device}`)).json();
  assert.ok(output.includes(code));
  await approve(device);
  assert.equal((await exit)[0], 0);
  const config = join(dir, 'hours');
  const [file] = await readdir(config);
  assert.equal((await stat(join(config, file))).mode & 0o777, 0o600);
  for (const command of ['sync', 'logout']) {
    const [status] = await once(spawn('python3', ['hours.py', command], cli), 'exit');
    assert.equal(status, 0);
  }
  assert.deepEqual(await readdir(config), []);
  assert.deepEqual(await (await page.request.get(`${api}/auth/devices`)).json(), { devices: [] });
});

async function exerciseJournal(t, api, headers) {
  const date = '2028-02-29';
  const url = `${api}/days/${date}`;
  const put = (body, target = url) =>
    fetch(target, { method: 'PUT', headers, body: JSON.stringify(body) });

  for (const endpoint of [url, `${api}/days`, `${api}/events`]) {
    assert.equal((await fetch(endpoint)).status, 401);
  }
  assert.equal((await fetch(url, { headers: { Authorization: 'Bearer invalid' } })).status, 401);
  process.env.HOURS_TOKEN = 'fixture';
  assert.equal((await fetch(url, { headers: { Authorization: 'Bearer fixture' } })).status, 401);
  const unauthorized = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: new URL(api).origin },
    body: '{}',
  });
  assert.equal(unauthorized.status, 401);
  const empty = await fetch(url, { headers });
  assert.equal(empty.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await empty.json(), { date, revision: 0, markdown: '' });
  for (const path of ['/2027-02-29', '/2026-13-01', '?from=2028-01-02&to=2028-01-01']) {
    assert.equal((await fetch(`${api}/days${path}`, { headers })).status, 400);
  }
  for (const revision of [false, '0', -1, 1.2, null]) {
    assert.equal((await put({ markdown: '', revision })).status, 400);
  }
  assert.equal((await put({ markdown: null, revision: 0 })).status, 400);
  assert.equal((await fetch(url, { method: 'PUT', headers, body: '{' })).status, 400);
  assert.equal((await put({ markdown: 'x'.repeat(4194304), revision: 0 })).status, 413);

  const events = await fetch(`${api}/events`, { headers });
  const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => reader.cancel());
  assert.equal((await reader.read()).value, 'data: refresh\n\n');
  const markdown = '# café\r\n\r\n- 1h Planning  ';
  const saved = await (await put({ markdown, revision: 0 })).json();
  assert.deepEqual(saved, { date, markdown, revision: 1 });
  assert.equal((await reader.read()).value, 'data: refresh\n\n');
  assert.deepEqual(await (await fetch(url, { headers })).json(), saved);

  const results = await Promise.all(
    ['desktop', 'mobile'].map((markdown) => put({ markdown, revision: 1 })),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const winner = await results.find((r) => r.ok).json();
  assert.deepEqual(await results.find((r) => !r.ok).json(), winner);
  assert.equal((await put({ markdown: 'later', revision: 0 }, `${api}/days/2028-03-01`)).status, 200);
  const range = await fetch(`${api}/days?from=${date}&to=${date}`, { headers });
  assert.deepEqual(await range.json(), { days: [winner] });
}
