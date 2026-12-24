import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startJournal } from './fixture.mjs';

test('authenticated journal and live updates', { timeout: 10000 }, async (t) => {
  const api = `${await startJournal(t)}/api`;
  const headers = { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' };
  const date = '2028-02-29';
  const url = `${api}/days/${date}`;
  const put = (body, target = url) =>
    fetch(target, { method: 'PUT', headers, body: JSON.stringify(body) });

  for (const endpoint of [url, `${api}/days`, `${api}/events`]) {
    assert.equal((await fetch(endpoint)).status, 401);
  }
  assert.equal((await fetch(url, { headers: { Authorization: 'Bearer invalid' } })).status, 401);
  delete process.env.HOURS_TOKEN;
  assert.equal((await fetch(url, { headers })).status, 503);
  process.env.HOURS_TOKEN = 'fixture';
  const unauthorized = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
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
});
