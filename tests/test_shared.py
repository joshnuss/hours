import asyncio
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib.util
import os
from pathlib import Path
import secrets
import sqlite3
import subprocess
import sys
import tempfile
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
        server = subprocess.Popen(
            ['node', str(Path(hours.__file__).parent / 'web/build/index.js')],
            env=dict(os.environ, ORIGIN='http://localhost', HOURS_DB=str(root / 'db'),
                     HOST='127.0.0.1', PORT='0', BODY_SIZE_LIMIT='4M'),
            stdout=subprocess.PIPE, text=True)
        self.addCleanup(server.stdout.close)
        self.addCleanup(server.wait, timeout=5)
        self.addCleanup(server.terminate)
        message = server.stdout.readline().strip()
        self.assertTrue(message.startswith('Listening on http://127.0.0.1:'), message)
        url = message.removeprefix('Listening on ').replace('127.0.0.1', 'localhost')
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

    @unittest.skipUnless(importlib.util.find_spec('mcp'), 'requires the MCP extra')
    def test_mcp_round_trip(self):
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client

        async def exercise():
            params = StdioServerParameters(command=sys.executable, args=[hours.__file__, 'mcp'],
                                           env={k: os.environ[k] for k in ('HOURS_URL', 'XDG_CONFIG_HOME')})
            async with stdio_client(params) as streams, ClientSession(*streams) as session:
                await session.initialize()
                tools = {tool.name: tool for tool in (await session.list_tools()).tools}
                uri = tools['hours_day'].meta['ui']['resourceUri']
                resource = (await session.read_resource(uri)).contents[0]
                self.assertEqual(resource.mimeType, 'text/html;profile=mcp-app')
                self.assertIn('hours_save', resource.text)
                day = (await session.call_tool('hours_day', {'date': self.date})).structuredContent
                self.assertEqual(day['revision'], 0)
                day['markdown'] = '- 20m Lunch'
                result = await session.call_tool('hours_save', day)
                saved = result.structuredContent
                self.assertEqual(saved['revision'], 1)
                day['markdown'] = 'stale'
                stale = await session.call_tool('hours_save', day)
                self.assertEqual(stale.structuredContent, dict(conflict=True, **saved))
                period = await session.call_tool('hours_range', {'start': self.date, 'end': self.date})
                self.assertEqual(period.structuredContent, {'days': [saved]})

        asyncio.run(exercise())
        sync(self.a)
        self.assertEqual((self.a / self.path).read_text(), '- 20m Lunch')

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
