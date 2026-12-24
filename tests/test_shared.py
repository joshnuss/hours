from concurrent.futures import ThreadPoolExecutor
import hashlib
import os
from pathlib import Path
import secrets
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from urllib.request import urlopen

import hours
from hours_shared import Client, Conflict, credential_path, sync


class JournalTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.a, self.b = root / 'a', root / 'b'
        self.path = Path('2026/12/23.md')
        self.date = '2026-12-23'
        url = self.start_server()
        env = patch.dict(os.environ, HOURS_URL=url, XDG_CONFIG_HOME=str(root), HOURS_DIR=str(self.a))
        env.start()
        self.addCleanup(env.stop)
        with urlopen(url + '/api/auth/status', timeout=5) as response:
            self.assertEqual(response.status, 200)
        secret = secrets.token_urlsafe(32)
        path = credential_path(url)
        path.parent.mkdir()
        path.write_text(secret)
        db = sqlite3.connect(root / 'db')
        self.addCleanup(db.close)
        with db:
            db.execute('INSERT INTO devices VALUES (?, ?, ?, ?)',
                       ('test', 'Desktop', 0, hashlib.sha256(secret.encode()).hexdigest()))
        self.client = Client()

    def start_server(self, port='0'):
        self.server = subprocess.Popen(
            ['node', str(Path(hours.__file__).parent / 'web/build/index.js')],
            env=dict(os.environ, ORIGIN='http://localhost', HOURS_DB=str(self.a.parent / 'db'),
                     HOST='127.0.0.1', PORT=port, BODY_SIZE_LIMIT='4M'),
            stdout=subprocess.PIPE, text=True)
        self.addCleanup(self.server.stdout.close)
        self.addCleanup(self.server.wait, timeout=5)
        self.addCleanup(self.server.kill)
        message = self.server.stdout.readline().strip()
        self.assertTrue(message.startswith('Listening on http://127.0.0.1:'), message)
        return message.removeprefix('Listening on ').replace('127.0.0.1', 'localhost')

    def test_watch_push_pull_and_reconnect(self):
        path = self.a / self.path
        path.parent.mkdir(parents=True)
        path.write_text('desktop draft')
        first = self.client.save(self.date, 'phone', 0)
        # CI shells can ignore SIGINT. Match a foreground terminal for this child.
        previous = signal.signal(signal.SIGINT, signal.default_int_handler)
        try:
            watcher = subprocess.Popen([sys.executable, hours.__file__, 'watch'])
        finally:
            signal.signal(signal.SIGINT, previous)
        self.addCleanup(watcher.wait, timeout=5)
        self.addCleanup(watcher.terminate)

        def wait_for(condition):
            deadline = time.monotonic() + 10
            while not condition():
                self.assertIsNone(watcher.poll())
                self.assertLess(time.monotonic(), deadline, 'Timed out waiting for hours watch')
                time.sleep(0.1)

        copy = self.a / '.hours-sync' / f"{self.date}.remote-{first['revision']}.md"
        wait_for(copy.exists)
        self.assertEqual(copy.read_text(), 'phone')
        self.client.save(self.date, 'new phone', first['revision'])
        other = path.with_name('24.md')
        remote = self.client.save('2026-12-24', 'another day', 0)
        wait_for(other.exists)
        self.assertEqual(other.read_text(), 'another day')
        self.assertEqual(path.read_text(), 'desktop draft')
        with self.assertRaisesRegex(ValueError, 'Conflicts'):
            sync(self.a, self.date)
        self.assertEqual(self.client.request('/' + self.date)['markdown'], 'new phone')

        temp = other.with_suffix('.tmp')
        temp.write_bytes(b'- 1h Desktop  \r\n')
        temp.replace(other)

        def saved():
            return self.client.request('/2026-12-24')

        wait_for(lambda: saved()['markdown'] == '- 1h Desktop  \r\n')
        self.assertEqual(saved()['revision'], remote['revision'] + 1)
        self.server.kill()
        self.server.wait(timeout=5)
        other.write_text('offline save')
        time.sleep(2)
        self.start_server(self.client.url.rsplit(':', 1)[1])
        wait_for(lambda: saved()['markdown'] == 'offline save')
        self.client.save('2026-12-25', 'after reconnect', 0)
        wait_for(other.with_name('25.md').exists)
        watcher.send_signal(signal.SIGINT)
        self.assertEqual(watcher.wait(timeout=5), 130)

    def test_login_rejects_unsafe_urls_without_echoing_them(self):
        for url in ('https://user:private@example.org', 'https://example.org?token=private',
                    'https://[private]', 'https://example.org\nprivate'):
            result = subprocess.run([sys.executable, hours.__file__, 'login'], input='',
                                    env=dict(os.environ, HOURS_URL=url), text=True, capture_output=True)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stdout, '')
            self.assertIn('Set HOURS_URL', result.stderr)
            self.assertNotIn('private', result.stderr)

    def test_sync_two_devices_and_stale_resolution(self):
        a, b = self.a / self.path, self.b / self.path
        a.parent.mkdir(parents=True)
        original = '# café\r\n\r\n- 1h Notes  '.encode()
        a.write_bytes(original)
        self.assertEqual(hours.main(['sync']), 0)
        sync(self.b)
        self.assertEqual(b.read_bytes(), original)
        b.write_text('phone')
        sync(self.b)
        a.write_text('desktop')
        with self.assertRaisesRegex(ValueError, 'Conflicts'):
            sync(self.a)
        self.assertEqual(a.read_text(), 'desktop')
        self.assertEqual(next((self.a / '.hours-sync').glob('*.remote-*.md')).read_text(), 'phone')
        b.write_text('new phone')
        sync(self.b)
        with self.assertRaisesRegex(ValueError, 'Conflicts'):
            sync(self.a, self.date)
        self.assertEqual(self.client.request('/' + self.date)['markdown'], 'new phone')
        a.write_text('merged')
        sync(self.a, self.date)
        sync(self.b)
        self.assertEqual(b.read_text(), 'merged')
        b.unlink()
        sync(self.b)
        self.assertEqual(b.read_text(), 'merged')

    def test_concurrent_create_and_first_sync(self):
        def write(text):
            try:
                return self.client.save(self.date, text, 0)
            except Conflict as exc:
                return exc
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(write, ['one', 'two']))
        winner, = [r for r in results if isinstance(r, dict)]
        loser, = [r for r in results if isinstance(r, Conflict)]
        self.assertEqual(loser.day, winner)
        path = self.a / self.path
        path.parent.mkdir(parents=True)
        path.write_bytes(b'')
        with self.assertRaisesRegex(ValueError, 'Conflicts'):
            sync(self.a)
        self.assertEqual(path.read_bytes(), b'')
        self.assertEqual(self.client.request()['days'], [winner])

    def test_range_validation_and_auth(self):
        self.assertEqual(self.client.request('/' + self.date),
                         dict(date=self.date, revision=0, markdown=''))
        self.client.save('2026-12-22', 'outside', 0)
        self.client.save(self.date, 'before', 0)
        day = self.client.save(self.date, 'after', 2)
        self.assertEqual(self.client.request('?from=2026-12-23&to=2026-12-23')['days'], [day])
        for suffix, body in [('/2026-02-29', None), ('/' + self.date, {'markdown': ''}),
                             ('/' + self.date, {'markdown': '', 'revision': False})]:
            with self.assertRaisesRegex(ValueError, '400'):
                self.client.request(suffix, body)
        self.client.secret = 'wrong'
        with self.assertRaisesRegex(ValueError, '401'):
            self.client.request()
