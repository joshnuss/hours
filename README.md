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
export HOURS_TOKEN="$(openssl rand -hex 32)"
npm --prefix web start
```

Open the server in a browser and sign in with the token. It stays in this tab until you sign out or close it. Tap an activity to edit it or open a day from Weekly or Monthly. The browser refreshes after saves and reconnects. For development, `npm --prefix web run dev` runs the UI and API together. After building, run `npm --prefix web test` with Playwright Chromium installed or `CHROME_PATH` set to a Chrome executable.

The server listens on `127.0.0.1:8765` by default (`HOST` and `PORT`). For other devices, use an HTTPS reverse proxy with response buffering disabled for `/api/events`. Use one server process so all subscribers receive live updates. Keep a stable random `HOURS_TOKEN` private: anyone with it can read and edit the entire journal. Back up `HOURS_DB` (default `~/.local/share/hours/journal.sqlite3`), which retains all revisions.

Send `Authorization: Bearer <token>` on every API request. Dates are local calendar dates (`YYYY-MM-DD`).

| Request | Result |
| --- | --- |
| `GET /api/days/2028-02-29` | The current `{date, markdown, revision}`. Missing days have empty Markdown and revision `0`. |
| `GET /api/days?from=2028-02-01&to=2028-02-29` | `{days: [...]}` with the latest saved version of each day in date order. Bounds are inclusive and optional. |
| `PUT /api/days/2028-02-29` | Send JSON such as `{"revision":0,"markdown":"- 1h Review\n"}` (4 MiB maximum). Returns the saved day or HTTP 409 with the current day. Keep the local draft and compare before retrying. |
| `GET /api/events` | Server-sent `data: refresh` on connection and after saves. Read the visible date range again on refresh. |
