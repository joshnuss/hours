import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { chromium, devices, request } from 'playwright';
import { startJournal } from './fixture.mjs';

test('live calendar totals and draft-safe edits against the Hours server', async (t) => {
  const origin = await startJournal(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ ...devices['Pixel 5'], timezoneId: 'America/Toronto' });
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date('2027-01-01T02:00:00Z'));
  const headers = { Origin: origin };
  const url = `${origin}/api/days/2026-12-31`;
  const read = async () => (await page.request.get(url, { headers })).json();
  async function update(markdown) {
    const { revision } = await read();
    const result = await page.request.put(url, { headers, data: { markdown, revision } });
    assert.equal(result.status(), 200);
  }
  const button = (name) => page.getByRole('button', { name, exact: true }).tap();
  assert.equal((await page.request.get(`${origin}/api/events`, { timeout: 2000 })).status(), 401);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: false,
    },
  });
  await page.goto(origin);
  await page.getByLabel('Setup code').fill('incorrect');
  await button('Create passkey');
  await page.getByText('Check the server setup code.').waitFor();
  await page.getByLabel('Setup code').fill(process.env.HOURS_SETUP_CODE);
  await button('Create passkey');
  await page.getByText('Waiting for your device…').waitFor();
  await button('Cancel');
  await page.getByText('Passkey request canceled.').waitFor();
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: true });
  await button('Create passkey');
  await page.getByText('Live', { exact: true }).waitFor();
  assert.equal(await page.locator('#duration').getAttribute('placeholder'), 'Hours');
  const today = page.getByRole('button', { name: 'Today' });
  assert.ok(await today.isDisabled());
  await button('Previous day');
  await page.getByText('Wed, Dec 30, 2026', { exact: true }).waitFor();
  await button('Today');
  await page.getByText('Thu, Dec 31, 2026', { exact: true }).waitFor();
  assert.ok(await today.isDisabled());
  assert.equal(await page.getByRole('button', { name: 'Sign out' }).count(), 0);
  await button('Settings');
  await page.getByText(/No connected devices/).waitFor();
  assert.equal(await page.getByRole('dialog').getByRole('button').last().innerText(), 'Sign out');
  await button('Sign out');
  await page.getByText('Sign in with passkey').waitFor();
  assert.equal((await page.request.get(url)).status(), 401);

  const cli = await request.newContext({ baseURL: origin });
  t.after(() => cli.dispose());
  const pending = await cli.post('/api/auth/device/start', { data: { name: 'Test desktop' } });
  const { id, code, pollSecret } = await pending.json();
  await page.goto(`${origin}/cli?device=${id}`);
  await page.getByText(code, { exact: true }).waitFor();
  const poll = () => cli.post('/api/auth/device/poll', { data: { id, pollSecret } });
  assert.equal((await poll()).status(), 202);
  await button('Approve with passkey');
  await page.getByText('Device approved').waitFor();
  assert.equal((await page.request.get(url)).status(), 401);
  const { token } = await (await poll()).json();
  const cliRead = () => cli.get(url, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await cliRead()).status(), 200);
  assert.equal((await poll()).status(), 404);
  await page.goto(origin);
  await button('Sign in with passkey');
  await button('Settings');
  await page.getByText(`${origin}/mcp`, { exact: true }).waitFor();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await button('Copy');
  await page.getByText('Copied', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${origin}/mcp`);
  await page.getByText('Test desktop').waitFor();
  await button('Revoke');
  await page
    .getByRole('dialog', { name: 'Revoke access?' })
    .getByRole('button', { name: 'Revoke' })
    .tap();
  await page.getByText(/No connected devices/).waitFor();
  assert.equal((await cliRead()).status(), 401);
  await t.test('approve, use and disconnect a remote assistant', async () => {
    await button('Sign out');
    await page.getByText('Sign in with passkey').waitFor();
    const redirect_uri = 'https://assistant.example.com/oauth/callback';
    const resource = `${origin}/mcp`;
    const registration = await cli.post('/oauth/register', {
      data: {
        client_name: 'Journal helper',
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: 'none',
      },
    });
    assert.ok(registration.ok(), await registration.text());
    const { client_id } = await registration.json();
    await page.route(`${redirect_uri}*`, (route) =>
      route.fulfill({ body: 'Returned to assistant' }),
    );
    async function consent(action) {
      const code_verifier = randomBytes(32).toString('base64url');
      const query = new URLSearchParams({
        client_id,
        redirect_uri,
        resource,
        scope: 'hours:journal',
        response_type: 'code',
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
        state: 'browser-test',
      });
      const consentPage = await page.goto(`${origin}/oauth/authorize?${query}`);
      assert.equal(consentPage.headers()['x-frame-options'], 'DENY');
      await page.getByText(redirect_uri, { exact: true }).waitFor();
      await page.getByText(/read and edit your entire journal/).waitFor();
      await button(action);
      await page.waitForURL(`${redirect_uri}*`);
      const params = new URL(page.url()).searchParams;
      assert.equal(params.get('state'), 'browser-test');
      return { params, code_verifier };
    }
    const denial = await consent('Deny');
    assert.equal(denial.params.get('error'), 'access_denied');
    assert.equal(denial.params.has('code'), false);
    const { params, code_verifier } = await consent('Approve with passkey');
    const exchange = await cli.post('/oauth/token', {
      form: {
        grant_type: 'authorization_code',
        code: params.get('code'),
        client_id,
        redirect_uri,
        resource,
        code_verifier,
      },
    });
    assert.ok(exchange.ok(), await exchange.text());
    const { access_token } = await exchange.json();
    const tools = () =>
      cli.post(resource, {
        headers: {
          Authorization: `Bearer ${access_token}`,
          Accept: 'application/json, text/event-stream',
        },
        data: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      });
    const result = await tools();
    assert.equal(result.status(), 200);
    assert.ok((await result.json()).result.tools.some((tool) => tool.name === 'hours_day'));
    assert.equal((await page.request.get(url)).status(), 401);
    await page.goto(origin);
    await button('Sign in with passkey');
    await button('Settings');
    await page.getByText('Journal helper').waitFor();
    await button('Disconnect');
    await page
      .getByRole('dialog', { name: 'Disconnect assistant?' })
      .getByRole('button', { name: 'Disconnect' })
      .tap();
    await page.getByText('No assistants connected.').waitFor();
    assert.equal((await tools()).status(), 401);
    await button('Close');
  });
  await update('# Work\r\n- 1h Planning');
  for (const [date, markdown] of [
    ['2026-12-01', '- 3h Reports'],
    ['2027-01-01', '- 2h Launch'],
  ]) {
    const response = await page.request.put(`${origin}/api/days/${date}`, {
      headers,
      data: { markdown, revision: 0 },
    });
    assert.equal(response.status(), 200);
  }
  await page.reload();
  await page.getByText('Live', { exact: true }).waitFor();
  await button('Edit Planning');
  await page.fill('#activity', 'My draft');
  await update('# Work\r\n- 30m Updated');
  await page.getByText(/Another device/).waitFor();
  assert.equal(await page.inputValue('#activity'), 'My draft');
  assert.ok(await page.isDisabled('#save'));
  await button('Keep as new activity');
  await button('Add');
  await page.locator('#total').filter({ hasText: '1h 30m' }).waitFor();
  const totals = () => page.locator('[role=group] button span').allTextContents();
  assert.deepEqual(await totals(), ['1h 30m', '3h 30m', '4h 30m']);
  const controls = page.locator('tbody [aria-label^="Move"], tbody [aria-label^="Drag"]');
  assert.equal(await controls.count(), 0);
  await page.locator('tbody tr:first-child td:nth-child(2)').tap({ force: true });
  assert.equal(await page.inputValue('#activity'), 'Updated');
  await button('Cancel');
  await button('Reorder');
  await button('Move up My draft');
  await page.locator('tbody tr:first-child').getByText('My draft').waitFor();
  assert.equal((await read()).markdown, '# Work\r\n- 1h My draft\r\n- 30m Updated\r\n');
  await update('- 1h First\r\n# Notes\r\n- 30m Second\r\n- 15m Third');
  const handle = (name) => page.getByRole('button', { name: `Drag ${name}` });
  await handle('Third').waitFor();
  await handle('First').dragTo(handle('Third'));
  await page.locator('tbody tr:last-child').getByText('First').waitFor();
  assert.equal((await read()).markdown, '- 30m Second\r\n# Notes\r\n- 15m Third\r\n- 1h First');
  await button('Done');
  assert.equal(await controls.count(), 0);
  await page.getByText('Third', { exact: true }).click();
  assert.equal(await page.inputValue('#duration'), '15m');
  await button('Cancel');
  await button('Remove Third');
  const sheet = page.getByRole('dialog', { name: 'Remove activity?' });
  await sheet.waitFor();
  await sheet.getByText('Cancel').tap();
  assert.equal(await page.locator('tbody tr').count(), 3);
  await button('Remove Third');
  await update('- 1h Changed');
  await page.locator('tbody').getByText('Changed').waitFor();
  await sheet.getByText('Remove', { exact: true }).tap();
  await page.getByText(/This day changed/).waitFor();
  assert.equal((await read()).markdown, '- 1h Changed');
  await button('Remove Changed');
  await sheet.getByText('Remove', { exact: true }).tap();
  await page.waitForSelector('#empty');
  assert.equal((await read()).markdown, '');
  await page.fill('#activity', 'Draft');
  await button('Week');
  await page.getByRole('dialog', { name: 'Discard changes?' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#activity'), 'Draft');
  await button('Week');
  await button('Discard');
  await page.waitForSelector('#days.week');
  assert.ok(await today.isDisabled());
  await update('- 45m Review');
  await page.locator('#total').filter({ hasText: '2h 45m' }).waitFor();
  assert.deepEqual(await totals(), ['45m', '2h 45m', '3h 45m']);
  await button('Fri, Jan 1, 2:00');
  await page.getByRole('button', { name: 'Edit Launch' }).waitFor();
  assert.ok(await today.isEnabled());
  assert.equal(
    await page.locator('#days.week [aria-pressed=true]').getAttribute('aria-label'),
    'Fri, Jan 1, 2:00',
  );
  assert.deepEqual(await totals(), ['2h', '2h 45m', '2h']);
  await button('Edit Launch');
  await page.fill('#duration', '30m');
  await button('Save');
  await page.locator('#total').filter({ hasText: '1h 15m' }).waitFor();
  assert.deepEqual(await totals(), ['30m', '1h 15m', '30m']);
  await button('Thu, Dec 31, 0:45');
  await button('Month');
  await page.getByText('December 2026', { exact: true }).waitFor();
  assert.ok(await today.isDisabled());
  await update('- 2h Release');
  await page.locator('#total').filter({ hasText: '5h' }).waitFor();
  assert.deepEqual(await totals(), ['2h', '2h 30m', '5h']);
  const widths = await page.locator('#days.month button [aria-hidden] > span').evaluateAll((bars) =>
    bars.map((bar) => bar.getBoundingClientRect().width),
  );
  assert.equal(widths.length, 31);
  assert.equal(widths[1], 0);
  assert.ok(widths[0] > 0 && Math.abs(widths[30] / widths[0] - 2 / 3) < 0.01);
  await button('Tue, Dec 1, 3:00');
  await page.getByRole('button', { name: 'Edit Reports' }).waitFor();
  assert.ok(await today.isEnabled());
  assert.equal(await page.innerText('#range'), 'December 2026');
  assert.deepEqual(await totals(), ['3h', '3h', '5h']);
  await button('Next month');
  await page.getByText('January 2027', { exact: true }).waitFor();
  assert.equal(await page.innerText('#total'), '30m');
  await button('Next month');
  await page.getByText('February 2027', { exact: true }).waitFor();
  assert.equal(await page.locator('#days button').count(), 28);
  await page.locator('#days button').last().tap();
  await page.getByText('Sun, Feb 28, 2027').waitFor();
  await page.getByText('No time logged for this day.').waitFor();
  assert.doesNotMatch(await page.innerText('body'), /Markdown/);
});
