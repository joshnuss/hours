"""MCP Apps bridge. Credentials stay in the stdio process."""
from functools import wraps
from inspect import isawaitable
from pathlib import Path
import sys
from time import monotonic

from . import Client, Conflict, check_date, origin


def logged(handler):
    @wraps(handler)
    async def call(*args, **kwargs):
        started = monotonic()
        outcome = 'error'
        try:
            result = handler(*args, **kwargs)
            if isawaitable(result):
                result = await result
            outcome = 'ok'
            if isinstance(result, dict):
                if result.get('conflict'):
                    outcome = 'conflict'
                elif result.get('expired'):
                    outcome = 'expired'
            return result
        finally:
            elapsed = (monotonic() - started) * 1000
            print(f'[mcp stdio] {handler.__name__} {outcome} {elapsed:.0f}ms', file=sys.stderr, flush=True)

    return call


def run():
    print(f'Hours MCP URL: {origin()}/mcp', file=sys.stderr, flush=True)
    try:
        import httpx
        from mcp.server.fastmcp import FastMCP
    except ImportError as exc:
        raise ValueError('Install the MCP extra with pip install ".[mcp]" on Python 3.10+.') from exc

    server = FastMCP('Hours', log_level='WARNING')
    client = Client()
    uri = 'ui://hours/day.html'

    @server.resource(uri, mime_type='text/html;profile=mcp-app')
    @logged
    def journal() -> str:
        return Path(__file__).with_name('day.html').read_text(encoding='utf-8')

    @server.tool(meta={'ui': {'resourceUri': uri}})
    @logged
    def hours_day(date: str) -> dict[str, object]:
        """Open a journal day (YYYY-MM-DD) with its Markdown and revision."""
        return client.request('/' + check_date(date))

    @server.tool()
    @logged
    def hours_range(start: str, end: str) -> dict[str, object]:
        """Read existing days in an inclusive YYYY-MM-DD range."""
        return client.request(f'?from={check_date(start)}&to={check_date(end)}')

    @server.tool()
    @logged
    def hours_save(date: str, markdown: str, revision: int) -> dict[str, object]:
        """Replace a day's full Markdown using its read revision. On conflict review both versions before retrying."""
        try:
            return client.save(date, markdown, revision)
        except Conflict as exc:
            return dict(conflict=True, **exc.day)

    @server.tool(meta={'ui': {'visibility': ['app']}}, annotations={'readOnlyHint': True})
    @logged
    async def hours_watch(after: int) -> dict[str, object]:
        """Wait for a journal change or heartbeat without exposing the device login."""
        headers = {'Authorization': 'Bearer ' + client.secret, 'Accept': 'text/event-stream'}
        async with httpx.AsyncClient(timeout=25) as http:
            async with http.stream('GET', client.url + '/api/events?cursor=1', headers=headers) as response:
                if response.status_code == 401:
                    return {'expired': True}
                response.raise_for_status()
                async for line in response.aiter_lines():
                    if line.startswith('id: '):
                        revision = int(line[4:])
                        if revision != after:
                            return {'revision': revision}
                    if line == ': heartbeat':
                        return {'revision': after}
                return {'expired': True}

    print('Running Hours on stdio.', file=sys.stderr, flush=True)
    server.run()
