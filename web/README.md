# Hours web app

See the [quickstart](../README.md#web-app) to run Hours locally. The server stores Markdown in SQLite and never edits desktop files directly.

## Hosting

1. Choose a stable hostname **before creating your passkey**. Set `ORIGIN` to the exact HTTPS address, e.g. `https://hours.example.org`, without a trailing slash.
2. Run one server process behind an HTTPS reverse proxy. Forward requests to `127.0.0.1:8765` (override with `HOST` and `PORT`). Disable buffering on `/api/events` for live updates.
3. Keep `HOURS_DB` (default `~/.local/share/hours/journal.sqlite3`) on persistent storage outside the web root. Back it up: it contains all revisions and access records.
4. Follow the [quickstart](../README.md#web-app) from the repository root, opening your HTTPS address instead of localhost. After registration, restart without `HOURS_SETUP_CODE`.

Each journal has one owner passkey. Choose a provider with sync and recovery. There’s no password fallback or web reset. Browser sessions last up to 30 days. The old `HOURS_TOKEN` no longer grants access.

## Development and API

From the repository root, `npm --prefix web run dev` runs the UI and API. Run `npm --prefix web run check` for type checks. After building, `npm --prefix web test` uses Python 3 and Playwright Chromium (or `CHROME_PATH`) with a virtual authenticator and temporary journals.

Browser requests use the HTTP-only session cookie. The CLI sends its own revocable device credential in the authorization header. Dates are local calendar dates (`YYYY-MM-DD`).

| Request | Result |
| --- | --- |
| `GET /api/days/2028-02-29` | The current `{date, markdown, revision}`. Missing days have empty Markdown and revision `0`. |
| `GET /api/days?from=2028-02-01&to=2028-02-29` | `{days: [...]}` with the latest saved version of each day in date order. Bounds are inclusive and optional. |
| `PUT /api/days/2028-02-29` | Send JSON such as `{"revision":0,"markdown":"- 1h Review\n"}` (4 MiB maximum). Returns the saved day or HTTP 409 with the current day. Keep the local draft and compare before retrying. |
| `GET /api/events` | Server-sent `data: refresh` on connection and after saves. Read the visible date range again on refresh. |

## Desktop sync

On each desktop, set `HOURS_URL` to the same origin and run `hours login`:

```sh
export HOURS_URL=http://localhost:8765
hours login
```

The CLI prints a link and opens your browser. **Only approve a login you started and whose six digits match your terminal.** The link expires in five minutes. Confirm with your passkey. The CLI never receives the passkey. It saves a separate credential per origin under `$XDG_CONFIG_HOME/hours` (default `~/.config/hours`) with owner-only file permissions. Keep this directory private. Run `hours logout` to revoke and remove it, or revoke a lost device in the web app. Browser sign-out does not revoke CLI devices.

Run `hours sync` before editing and after closing your editor. The first sync uploads **all** dated UTF-8 Markdown files in `HOURS_DIR` (default `~/hours`) and downloads missing days. For a trial, use a separate directory and database. Removing a file locally restores it at the next sync. Save an empty file to clear a day everywhere.

If two devices edit the same day, sync leaves your draft alone and prints the path of a remote copy. Compare them, edit your normal file and run `hours sync --resolve YYYY-MM-DD`. Another change during review causes a new conflict. Keep `.hours-sync/` private and local: it contains sync state, previous files and conflict copies.

## MCP

For a remote assistant, copy the MCP server URL from **Settings** and add it as a Streamable HTTP connection. Use a client that supports OAuth dynamic registration and S256 PKCE. Start the connection from the assistant, check the exact callback address in Hours, then approve with your passkey. Client names are self-reported. **Approval allows reading and replacing any day in the journal.** Disconnect the assistant in Settings to revoke access immediately. Access tokens last up to one hour and rotating refresh tokens work for up to 30 days from approval.

The assistant must be able to reach the server over HTTPS. For assistants that call Hours directly from browser JavaScript, set `HOURS_MCP_ORIGINS` to the exact trusted browser origins, comma-separated, without trailing slashes. Server-side clients need no browser allowlist. Rate-limit public registration and authorization requests at the reverse proxy. Hours advertises `/oauth/register`, `/oauth/authorize` and `/oauth/token` through OAuth discovery. Public clients use `token_endpoint_auth_method=none`, `scope=hours:journal` and the full MCP URL as `resource`. Neither browser cookies nor desktop credentials authorize MCP requests.

For an optional stdio MCP bridge, install `pip install '.[mcp]'` in a Python 3.10+ virtual environment. After `hours login`, configure a trusted host to launch `hours mcp` as the same OS user with the same `HOURS_URL` and configuration directory. `hours_day` opens a Markdown editor in MCP Apps hosts. Text clients can also call `hours_day`, `hours_range` and `hours_save`. Review any `conflict: true` response before saving again. Run `python3 -m unittest discover -s tests` after building the web app to exercise the integrations.
