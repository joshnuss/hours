"""MCP Apps bridge. Credentials stay in the stdio process."""
from functools import wraps
from itertools import count
from pathlib import Path
import sys
from time import monotonic

from . import Client, Conflict, check_date, origin

calls = count(1)


def logged(handler):
    @wraps(handler)
    def call(*args, **kwargs):
        call_id = next(calls)
        print(f'[mcp stdio] {handler.__name__} start #{call_id}', file=sys.stderr, flush=True)
        started = monotonic()
        outcome = 'error'
        try:
            result = handler(*args, **kwargs)
            outcome = 'conflict' if isinstance(result, dict) and result.get('conflict') else 'ok'
            return result
        except Exception as exc:
            outcome = f'error {type(exc).__name__}'
            raise
        finally:
            elapsed = (monotonic() - started) * 1000
            print(f'[mcp stdio] {handler.__name__} {outcome} {elapsed:.0f}ms #{call_id}',
                  file=sys.stderr, flush=True)

    return call


def run():
    print(f'[mcp stdio] Web server MCP URL: {origin()}/mcp (HTTP requests log on the web server)',
          file=sys.stderr, flush=True)
    try:
        from mcp.server.fastmcp import FastMCP
        from pydantic import StrictStr, conint
        from typing_extensions import TypedDict
    except ImportError as exc:
        raise ValueError('Install the MCP extra with pip install ".[mcp]" on Python 3.10+.') from exc

    server = FastMCP('Hours', log_level='WARNING')
    client = Client()
    uri = 'ui://hours/day.html'
    NonNegativeInt = conint(strict=True, ge=0)

    @server.resource(uri, mime_type='text/html;profile=mcp-app')
    @logged
    def journal() -> str:
        return Path(__file__).with_name('day.html').read_text(encoding='utf-8')

    class Entry(TypedDict):
        id: str
        activity: str
        duration: str
        minutes: float

    class Day(TypedDict):
        date: str
        revision: int
        entries: list[Entry]
        total: float
        invalid: int

    class Period(TypedDict):
        days: list[Day]

    class WriteResult(Day):
        conflict: bool

    @server.tool(meta={'ui': {'resourceUri': uri}}, annotations={'readOnlyHint': True})
    @logged
    def hours_day(date: str) -> Day:
        """Read activities and revision for one day (YYYY-MM-DD). IDs change on every write."""
        return client.request('/activities?date=' + check_date(date))

    @server.tool(annotations={'readOnlyHint': True})
    @logged
    def hours_range(start: str, end: str) -> Period:
        """Read existing days in an inclusive YYYY-MM-DD range."""
        return client.request(f'/activities?from={check_date(start)}&to={check_date(end)}')

    def write(op, date, revision, **fields):
        body = dict(op=op, date=check_date(date), revision=revision)
        body.update({key: value for key, value in fields.items() if value is not None})
        try:
            return client.request('/activities', body)
        except Conflict as exc:
            return exc.day

    @server.tool(annotations={'destructiveHint': False})
    @logged
    def hours_add(date: str, revision: NonNegativeInt, activity: str, duration: str) -> WriteResult:
        """Append one activity. Use a duration like 45m or 1h30m."""
        return write('add', date, revision, activity=activity, duration=duration)

    @server.tool()
    @logged
    def hours_edit(date: str, revision: NonNegativeInt, id: StrictStr,
                   activity: str | None = None, duration: str | None = None) -> WriteResult:
        """Change activity, duration or both for one ID. Omitted fields stay unchanged."""
        return write('edit', date, revision, id=id, activity=activity, duration=duration)

    @server.tool()
    @logged
    def hours_move(date: str, revision: NonNegativeInt, id: StrictStr, to: NonNegativeInt) -> WriteResult:
        """Move one activity to a zero-based position in this day."""
        return write('move', date, revision, id=id, to=to)

    @server.tool(annotations={'destructiveHint': True})
    @logged
    def hours_remove(date: str, revision: NonNegativeInt, id: StrictStr) -> WriteResult:
        """Remove exactly one activity by ID. Review the returned day on conflict."""
        return write('remove', date, revision, id=id)

    print('[mcp stdio] Ready. Waiting for a client on stdin. No HTTP listener started.',
          file=sys.stderr, flush=True)
    server.run()
