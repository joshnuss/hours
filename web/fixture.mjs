import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function startJournal(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hours-'));
  process.env.HOURS_DB = join(dir, 'test.db');
  delete process.env.ORIGIN;
  process.env.HOURS_SETUP_CODE = 'test-only-setup-code-for-virtual-passkeys';
  process.env.BODY_SIZE_LIMIT = '4M';
  const { handler } = await import('./build/handler.js');
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    await rm(dir, { recursive: true });
  });
  return `http://localhost:${server.address().port}`;
}
