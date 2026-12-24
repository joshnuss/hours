"""MCP Apps bridge. Credentials stay in the stdio process."""
from pathlib import Path

from . import Client, Conflict, check_date


def run():
    try:
        from mcp.server.fastmcp import FastMCP
    except ImportError as exc:
        raise ValueError('Install the MCP extra with pip install ".[mcp]" on Python 3.10+.') from exc

    server = FastMCP('Hours')
    client = Client()
    uri = 'ui://hours/day.html'

    @server.resource(uri, mime_type='text/html;profile=mcp-app')
    def journal() -> str:
        return Path(__file__).with_name('day.html').read_text(encoding='utf-8')

    @server.tool(meta={'ui': {'resourceUri': uri}})
    def hours_day(date: str) -> dict[str, object]:
        """Open a journal day (YYYY-MM-DD) with its Markdown and revision."""
        return client.request('/' + check_date(date))

    @server.tool()
    def hours_range(start: str, end: str) -> dict[str, object]:
        """Read existing days in an inclusive YYYY-MM-DD range."""
        return client.request(f'?from={check_date(start)}&to={check_date(end)}')

    @server.tool()
    def hours_save(date: str, markdown: str, revision: int) -> dict[str, object]:
        """Replace a day's full Markdown using its read revision. On conflict review both versions before retrying."""
        try:
            return client.save(date, markdown, revision)
        except Conflict as exc:
            return dict(conflict=True, **exc.day)

    server.run()
