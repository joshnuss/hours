import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startJournal } from './fixture.mjs';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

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
    const publicKey = await options.json();
    if (action === 'login') {
      assert.deepEqual(publicKey.allowCredentials, [{ id: registration.id, type: 'public-key' }]);
    }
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
      { action, options: publicKey },
    );
  };
  const setupCode = process.env.HOURS_SETUP_CODE;
  delete process.env.HOURS_SETUP_CODE;
  assert.equal((await post('register/options', { setupCode })).status(), 403);
  process.env.HOURS_SETUP_CODE = setupCode;
  assert.equal((await post('register/options', { setupCode: 'wrong' })).status(), 403);
  assert.equal((await post('device/start', { name: 'Laptop' })).status(), 409);
  // A password manager can save a passkey before the browser finishes setup.
  const abandoned = await ceremony('register', { setupCode });
  const registration = await ceremony('register', { setupCode });
  assert.notEqual(abandoned.id, registration.id);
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
  assert.equal((await fetch(`${origin}/mcp`, { headers })).status, 401);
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
  const existing = {
    '2020/02/29.md': '# Notes\r\n\r\n- 1h Café  \r\n',
    '2023/12/31.md': '- 20m Review\n<!-- private formatting -->',
  };
  for (const [name, text] of Object.entries(existing)) {
    const path = join(cli.env.HOURS_DIR, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  for (const command of ['sync', 'logout']) {
    const [status] = await once(spawn('python3', ['hours.py', command], cli), 'exit');
    assert.equal(status, 0);
  }
  assert.deepEqual(await readdir(config), []);
  assert.deepEqual(await (await page.request.get(`${api}/auth/devices`)).json(), { devices: [] });
  for (const [name, text] of Object.entries(existing)) {
    assert.equal(await readFile(join(cli.env.HOURS_DIR, name), 'utf8'), text);
    const date = name.slice(0, -3).replaceAll('/', '-');
    assert.equal((await (await page.request.get(`${api}/days/${date}`)).json()).markdown, text);
  }
  await t.test('remote assistant reads imported days and saves with revision checks', async (t) => {
    await exerciseMcp(t, origin, page, post, ceremony);
  });
});

async function exerciseMcp(t, origin, page, post, ceremony) {
  const serverUrl = new URL(`${origin}/mcp`);
  const challenge = await page.request.get(serverUrl.href);
  assert.equal(challenge.status(), 401);
  const resourceMetadataUrl = new URL(
    challenge.headers()['www-authenticate'].match(/resource_metadata="([^"]+)"/)[1],
  );
  const redirectUrl = 'https://assistant.example/callback';
  process.env.HOURS_MCP_ORIGINS = 'https://assistant.example';
  const browser = { origin: 'https://assistant.example' };
  const preflight = await fetch(serverUrl, { method: 'OPTIONS', headers: browser });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), browser.origin);
  assert.equal(
    (await page.request.post(`${origin}/api/auth/logout`, { headers: browser, data: {} })).status(),
    403,
  );
  let info, tokens, authorization, verifier;
  const provider = {
    redirectUrl,
    clientMetadata: {
      client_name: 'Assistant',
      redirect_uris: [redirectUrl],
      token_endpoint_auth_method: 'none',
    },
    clientInformation: () => info,
    saveClientInformation: (value) => (info = value),
    tokens: () => tokens,
    saveTokens: (value) => (tokens = value),
    codeVerifier: () => verifier,
    saveCodeVerifier: (value) => (verifier = value),
    state: () => 'return here',
    redirectToAuthorization: (url) => (authorization = url),
  };
  assert.equal(await auth(provider, { serverUrl, resourceMetadataUrl }), 'REDIRECT');
  const start = async () => {
    const response = await fetch(authorization, { redirect: 'manual' });
    assert.equal(response.status, 303, await response.text());
    return new URL(response.headers.get('location'), origin).searchParams.get('request');
  };
  const invalid = new URL(authorization);
  invalid.searchParams.set('redirect_uri', 'https://other.example/callback');
  assert.equal((await fetch(invalid, { redirect: 'manual' })).status, 400);
  const denied = await start();
  const denial = await (await post('deny', { assistant: denied })).json();
  assert.equal(new URL(denial.redirect).searchParams.get('error'), 'access_denied');
  assert.equal((await post('login/options', { assistant: denied })).status(), 404);
  const approve = async () => {
    const assistant = await start();
    const details = await (await fetch(`${origin}/api/auth/assistant?id=${assistant}`)).json();
    assert.deepEqual(details, {
      name: 'Assistant',
      redirectUri: redirectUrl,
      scope: 'hours:journal',
    });
    const response = await ceremony('login', { assistant });
    const result = await (await post('login/verify', { response, assistant })).json();
    const callback = new URL(result.redirect);
    assert.equal(callback.searchParams.get('state'), 'return here');
    return callback.searchParams.get('code');
  };
  const token = (params) =>
    fetch(`${origin}/oauth/token`, {
      method: 'POST',
      body: new URLSearchParams({ client_id: info.client_id, resource: serverUrl.href, ...params }),
    });
  const redeem = (code, code_verifier) =>
    token({ grant_type: 'authorization_code', redirect_uri: redirectUrl, code, code_verifier });
  assert.equal((await redeem(await approve(), 'x'.repeat(43))).status, 400);
  const authorizationCode = await approve();
  assert.equal(
    await auth(provider, { serverUrl, resourceMetadataUrl, authorizationCode }),
    'AUTHORIZED',
  );
  assert.equal((await redeem(authorizationCode, verifier)).status, 400);
  const headers = { Authorization: `Bearer ${tokens.access_token}` };
  assert.equal((await fetch(`${origin}/api/days`, { headers })).status, 401);
  const errors = t.mock.method(console, 'error');
  assert.equal(
    (await fetch(serverUrl, { headers: { ...headers, origin: 'https://other.example' } })).status,
    403,
  );
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(serverUrl, {
      requestInit: { headers: { ...headers, ...browser } },
    }),
  );
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'hours_add',
    'hours_day',
    'hours_edit',
    'hours_move',
    'hours_range',
    'hours_remove',
  ]);
  for (const tool of tools) {
    assert.ok(tool.outputSchema.properties);
    assert.equal(tool._meta.ui.resourceUri, 'ui://hours/day.html');
    assert.doesNotMatch(JSON.stringify(tool), /markdown/i);
  }
  const remove = tools.find((t) => t.name === 'hours_remove');
  assert.deepEqual(remove.inputSchema.required.sort(), ['date', 'id', 'revision']);
  assert.equal(remove.annotations.destructiveHint, true);
  const call = async (name, args, action) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result.content));
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.doesNotMatch(JSON.stringify(result), /markdown|# Notes/i);
    if (action) {
      await show(result);
      await app.getByText(action, { exact: true }).waitFor();
      const amounts = await app.locator('tbody td:last-child, tfoot td').evaluateAll((cells) =>
        cells.map((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return range.getBoundingClientRect().right;
        }),
      );
      assert.equal(amounts[0], amounts[1]);
    } else {
      assert.equal(result._meta?.modification, undefined);
    }
    return result.structuredContent;
  };
  const date = '2020-02-29';
  const day = await call('hours_day', { date });
  assert.deepEqual(day.entries, [
    { id: day.entries[0].id, activity: 'Café', duration: '1h', minutes: 60 },
  ]);
  assert.equal((await call('hours_range', { start: date, end: '2023-12-31' })).days.length, 2);
  const uri = tools.find((tool) => tool.name === 'hours_day')._meta.ui.resourceUri;
  const html = (await client.readResource({ uri })).contents[0].text;
  assert.ok(!html.includes(tokens.access_token));
  const host = await page.context().browser().newPage();
  host.setDefaultTimeout(4000);
  await host.goto(`${origin}/api/auth/status`);
  await host.setContent('<body></body>');
  await host.evaluate(
    ({ html, day }) => {
      const frame = document.createElement('iframe');
      frame.sandbox = 'allow-scripts';
      frame.width = '320';
      window.calls = [];
      addEventListener('message', ({ source, data: { id, method, params } }) => {
        if (source !== frame.contentWindow) return;
        const send = (message) => source.postMessage({ jsonrpc: '2.0', ...message }, '*');
        if (method === 'ui/initialize') send({ id, result: { hostContext: { theme: 'dark' } } });
        if (method === 'ui/notifications/initialized')
          send({ method: 'ui/notifications/tool-result', params: { structuredContent: day } });
        if (method === 'tools/call') window.calls.push(params);
        if (method === 'ui/notifications/size-changed') frame.height = params.height;
      });
      frame.srcdoc = html;
      document.body.append(frame);
    },
    { html, day },
  );
  const app = host.frameLocator('iframe');
  const show = (params) =>
    host.evaluate((params) => {
      document
        .querySelector('iframe')
        .contentWindow.postMessage(
          { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params },
          '*',
        );
    }, params);
  await app.getByText('Café').waitFor();
  const snapshot = await app.locator('table').innerText();
  assert.equal(await app.locator('tfoot td').innerText(), '1h 00m');
  assert.equal(await app.locator('button, input, a, form, nav').count(), 0);
  const background = () =>
    app.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor);
  const dark = await background();
  assert.equal(await app.locator('html').getAttribute('data-theme'), 'dark');
  const range = async (start, end) =>
    show(
      await client.callTool({
        name: 'hours_range',
        arguments: { start, end },
      }),
    );
  await range('2020-02-28', '2020-02-28');
  await app.getByText('No activities logged.').waitFor();
  assert.equal(await app.locator('caption').innerText(), 'Friday, Feb 28, 2020');
  assert.equal(await app.locator('tfoot td').innerText(), '0m');
  await range('2020-02-26', '2020-02-28');
  await app.getByText('Date', { exact: true }).waitFor();
  assert.equal(await app.locator('tbody td').innerText(), 'No activities logged.');
  assert.equal(await app.locator('tfoot td').innerText(), '0m');
  await range(date, date);
  await app.getByText('Café').waitFor();
  assert.equal(await app.locator('table').innerText(), snapshot);
  await range('2020-02-28', '2020-03-01');
  await app.getByText('Date', { exact: true }).waitFor();
  assert.match(await app.locator('caption').innerText(), /Feb 28.*Mar 1, 2020/);
  assert.equal(await app.locator('tbody tr').count(), 1);
  assert.equal(await app.locator('tbody td').first().innerText(), 'Saturday, Feb 29, 2020');
  assert.doesNotMatch(await app.locator('table').innerText(), /Café/);
  const added = await call(
    'hours_add',
    {
      date,
      revision: day.revision,
      activity: 'Walk',
      duration: '15m',
    },
    'Added',
  );
  assert.deepEqual(await app.locator('tbody td').allInnerTexts(), ['Walk', '+15m']);
  assert.equal(await app.locator('tfoot td').innerText(), '1h 15m');
  await host.evaluate(() => {
    document
      .querySelector('iframe')
      .contentWindow.postMessage(
        {
          jsonrpc: '2.0',
          method: 'ui/notifications/host-context-changed',
          params: { theme: 'light' },
        },
        '*',
      );
  });
  await app.locator('html[data-theme=light]').waitFor();
  assert.notEqual(await background(), dark);
  const edited = await call(
    'hours_edit',
    {
      date,
      revision: added.revision,
      id: added.entries[0].id,
      activity: 'Design',
      duration: '1h',
    },
    'Edited',
  );
  assert.equal(await app.locator('del').innerText(), 'Café');
  assert.match(await app.locator('tbody').innerText(), /Design/);
  const desktop = async () => (await page.request.get(`${origin}/api/days/${date}`)).json();
  assert.equal((await desktop()).markdown, '# Notes\r\n\r\n- 1h Design  \r\n- 15m Walk\r\n');
  const target = { date, revision: edited.revision, id: edited.entries[0].id };
  const moved = await call('hours_move', { ...target, to: 1 }, 'Moved');
  assert.deepEqual(await app.locator('tbody td').allInnerTexts(), ['Design #1 → #2', '1h 00m']);
  assert.equal(await app.locator('tfoot td').innerText(), '1h 15m');
  assert.deepEqual(
    moved.entries.map((e) => e.activity),
    ['Walk', 'Design'],
  );
  for (const revision of [edited.revision, moved.revision]) {
    assert.deepEqual(await call('hours_edit', { ...target, revision, duration: '2h' }), {
      ...moved,
      conflict: true,
    });
    assert.deepEqual(await call('hours_remove', { ...target, revision }), {
      ...moved,
      conflict: true,
    });
  }
  const current = { date, revision: moved.revision, id: moved.entries[1].id };
  for (const fields of [
    { entries: [] },
    { activity: 'Bad\n- 1h Extra' },
    { duration: 'bad' },
    { activity: 'New', op: 'remove' },
  ]) {
    const result = await client.callTool({
      name: 'hours_edit',
      arguments: { ...current, ...fields },
    });
    assert.equal(result.isError, true);
  }
  const shortened = await call(
    'hours_edit',
    { ...current, duration: '30m' },
    'Edited',
  );
  assert.equal(await app.locator('del').innerText(), '1h 00m');
  assert.equal(await app.locator('tbody td').last().innerText(), '1h 00m\n30m');
  assert.equal(await app.locator('tfoot td').innerText(), '45m');
  assert.equal(shortened.total, 45);
  assert.equal((await desktop()).markdown, '# Notes\r\n\r\n- 15m Walk\r\n- 30m Design  \r\n');
  const removed = await call(
    'hours_remove',
    {
      date,
      revision: shortened.revision,
      id: shortened.entries[0].id,
    },
    'Removed',
  );
  assert.deepEqual(await app.locator('del').allInnerTexts(), ['Walk', '15m']);
  assert.equal(await app.locator('tfoot td').innerText(), '30m');
  assert.equal(removed.conflict, false);
  const update = (revision, markdown) =>
    page.request.put(`${origin}/api/days/${date}`, {
      headers: { origin },
      data: { revision, markdown },
    });
  const saved = await (await update(removed.revision, '- 10m Meet')).json();
  const latest = await call('hours_day', { date });
  assert.equal(latest.entries[0].activity, 'Meet');
  const stale = await call('hours_edit', { ...target, activity: 'Stale' });
  assert.deepEqual(stale, { ...latest, conflict: true });
  await show({ structuredContent: stale });
  await app.getByText(/Nothing saved/).waitFor();
  assert.deepEqual(await (await page.request.get(`${origin}/api/days/${date}`)).json(), saved);
  const refresh = (refresh_token) => token({ grant_type: 'refresh_token', refresh_token });
  const rotated = await (await refresh(tokens.refresh_token)).json();
  assert.ok(rotated.access_token);
  await update(saved.revision, '- 30m Private');
  assert.deepEqual(await host.evaluate(() => window.calls), []);
  assert.doesNotMatch(await app.locator('body').innerText(), /Private/);
  await host.close();
  await client.close();
  assert.equal((await fetch(serverUrl, { headers })).status, 401);
  const logs = errors.mock.calls.map((call) => call.arguments.join(' ')).join('\n');
  errors.mock.restore();
  assert.match(logs, /HTTP 403/);
  assert.match(logs, /HTTP 401/);
  assert.match(logs, /\[mcp http\] #\d+ initialize/);
  assert.match(logs, /tool error/);
  assert.match(logs, /hours_edit conflict/);
  const request = logs.match(/\[mcp http\] (#\d+) hours_day start/)[1];
  const trace = logs.split('\n').filter((line) => line.includes(`${request} `)).join('\n');
  assert.match(trace, /POST start.*tools\/call.*hours_day start.*hours_day ok \d+ms.*HTTP 200 \d+ms/s);
  assert.ok(!logs.includes(tokens.access_token));
  assert.doesNotMatch(logs, /Café|Design|Private|2020-02-29/);
  const list = async () =>
    (await (await page.request.get(`${origin}/api/auth/assistants`)).json()).assistants;
  assert.equal((await list()).length, 1);
  assert.equal((await refresh(tokens.refresh_token)).status, 400);
  assert.equal((await refresh(rotated.refresh_token)).status, 400);
  const next = await (await redeem(await approve(), verifier)).json();
  const [grant] = await list();
  assert.equal((await post('disconnect', { id: grant.id })).status(), 200);
  assert.equal((await refresh(next.refresh_token)).status, 400);
  assert.equal(
    (await fetch(serverUrl, { headers: { Authorization: `Bearer ${next.access_token}` } })).status,
    401,
  );
}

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
  assert.equal(
    (await put({ markdown: 'later', revision: 0 }, `${api}/days/2028-03-01`)).status,
    200,
  );
  const range = await fetch(`${api}/days?from=${date}&to=${date}`, { headers });
  assert.deepEqual(await range.json(), { days: [winner] });
}
