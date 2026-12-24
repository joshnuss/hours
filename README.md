A TUI for tracking hours in Markdown format.

## Usage

```sh
hours                 # edit today
hours -1              # edit yesterday
hours tue             # Tuesday of this Monday–Sunday week (also tuesday)
hours -tuesday        # Tuesday on or before today (also -tue)
hours +tuesday        # Tuesday on or after today (also +tue)
hours stats           # this week (Monday–Sunday)
hours stats -1        # last week
hours export          # copy this week for Google Sheets
hours export day      # copy today for Google Sheets
hours export week -1  # copy last week
```

Hours are written as Markdown lists to `~/hours/YYYY/MM/DD.md`

```markdown
- 1h Meeting with John
- 15m Sending e-mails
- 1h30m Project work
```

## Setup

Clone the repo:

```sh
git clone https://github.com/joshnuss/hours.git ~/hours
cd ~/hours
```

Add this line to `~/.bashrc` or `~/.zshrc`, then open a new terminal:

```sh
export PATH="$HOME/hours:$PATH"

# add command completions
source "$HOME/hours/completions/hours"
```

## Web app and shared journal API

The optional SvelteKit server stores whole Markdown days in SQLite. It never scans or edits your desktop files. To try it with Node.js 24 or later, run these commands from the repository root:

```sh
npm --prefix web ci
npm --prefix web run check
npm --prefix web run build
export HOURS_SETUP_CODE="$(openssl rand -hex 32)"
printf 'One-time setup code: %s\n' "$HOURS_SETUP_CODE"
npm --prefix web start
```

Open `http://localhost:8765` in a passkey-capable browser. Use **localhost**, not the numeric IP in the server log. Enter the private setup code and create a passkey. Only the first registration succeeds. Stop the server, `unset HOURS_SETUP_CODE`, then run `npm --prefix web start` again. The previous `HOURS_TOKEN` no longer grants access, including for existing journals. Existing Markdown and revisions stay in SQLite.

Each journal has **one owner passkey**. Use a passkey provider that syncs to your other devices and has a recovery plan. There is no password fallback or web reset. Browser sessions last up to 30 days; signing out invalidates the current session. Tap an activity to edit it or open a day from Weekly or Monthly. The browser refreshes after saves and reconnects.

For access beyond your computer, choose a stable domain **before registration**. Passkeys are bound to the hostname. Use an HTTPS reverse proxy, set `ORIGIN` to the exact public origin (e.g. `https://hours.example.org`, no trailing slash), and disable buffering on `/api/events`. The server listens on `127.0.0.1:8765` by default (`HOST` and `PORT`). Run one process for pending approvals and live updates. Use persistent storage and back up `HOURS_DB` (default `~/.local/share/hours/journal.sqlite3`) outside the web root. The database contains all revisions and access records.

For development, `npm --prefix web run dev` runs both UI and API. After building, `npm --prefix web test` uses Python 3 and Playwright Chromium (or `CHROME_PATH`) with a virtual authenticator and temporary journals.

Browser requests use the HTTP-only session cookie. The CLI sends its own revocable device credential in the authorization header. Dates are local calendar dates (`YYYY-MM-DD`).

| Request | Result |
| --- | --- |
| `GET /api/days/2028-02-29` | The current `{date, markdown, revision}`. Missing days have empty Markdown and revision `0`. |
| `GET /api/days?from=2028-02-01&to=2028-02-29` | `{days: [...]}` with the latest saved version of each day in date order. Bounds are inclusive and optional. |
| `PUT /api/days/2028-02-29` | Send JSON such as `{"revision":0,"markdown":"- 1h Review\n"}` (4 MiB maximum). Returns the saved day or HTTP 409 with the current day. Keep the local draft and compare before retrying. |
| `GET /api/events` | Server-sent `data: refresh` on connection and after saves. Read the visible date range again on refresh. |

## Desktop sync and MCP

On each desktop, set `HOURS_URL` to the same origin and run `hours login`:

```sh
export HOURS_URL=http://localhost:8765
hours login
```

The CLI prints a link and opens your browser. **Only approve a login you started and whose six digits match your terminal.** The link expires in five minutes. Confirm with your passkey. The CLI never receives the passkey. It saves a separate credential per origin under `$XDG_CONFIG_HOME/hours` (default `~/.config/hours`) with owner-only file permissions. Keep this directory private. Run `hours logout` to revoke and remove it, or revoke a lost device in the web app. Browser sign-out does not revoke CLI devices.

Run `hours watch` in a terminal and leave it running while you edit. It syncs on startup, checks for local saves about once a second and listens for changes from other devices. You can keep editing offline. Hours retries automatically when the server comes back. Press Ctrl+C to stop. For a one-time exchange, run `hours sync` instead.

The first sync uploads **all** dated UTF-8 Markdown files in `HOURS_DIR` (default `~/hours`) and downloads missing days. For a trial, use a separate directory and database. Removing a file locally restores it at the next sync. Save an empty file to clear a day everywhere.

If two devices edit the same day, sync leaves your draft alone and prints the path of a remote copy. Other days keep syncing. Compare the two versions, edit your normal file and run `hours sync --resolve YYYY-MM-DD` in another terminal. Another change during review causes a new conflict. Keep `.hours-sync/` private and local: it contains sync state, previous files and conflict copies.

For a remote assistant, add `https://hours.example.org/mcp` (substitute your server) as a Streamable HTTP connection. Use a client that supports OAuth dynamic registration and S256 PKCE. Start the connection from the assistant, check the exact callback address in Hours, then approve with your passkey. Client names are self-reported. **Approval allows reading and replacing any day in the journal.** Disconnect the assistant in Settings to revoke access immediately. Access tokens last up to one hour and rotating refresh tokens work for up to 30 days from approval.

The assistant must be able to reach the server over HTTPS. For assistants that call Hours directly from browser JavaScript, set `HOURS_MCP_ORIGINS` to the exact trusted browser origins, comma-separated, without trailing slashes. Server-side clients need no browser allowlist. Rate-limit public registration and authorization requests at the reverse proxy. Hours advertises `/oauth/register`, `/oauth/authorize` and `/oauth/token` through OAuth discovery. Public clients use `token_endpoint_auth_method=none`, `scope=hours:journal` and the full MCP URL as `resource`. Neither browser cookies nor desktop credentials authorize MCP requests.

For an optional stdio MCP bridge, install `pip install '.[mcp]'` in a Python 3.10+ virtual environment. After `hours login`, configure a trusted host to launch `hours mcp` as the same OS user with the same `HOURS_URL` and configuration directory. `hours_day` opens a Markdown editor in MCP Apps hosts. Text clients can also call `hours_day`, `hours_range` and `hours_save`. Review any `conflict: true` response before saving again. Run `python3 -m unittest discover -s tests` after building the web app to exercise the integrations.
