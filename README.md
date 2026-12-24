# Hours

Track time in Markdown on your desktop and sync it with your phone.

```sh
git clone https://github.com/joshnuss/hours.git ~/hours
cd ~/hours
```

If you use asdf, run `asdf install` from the repo root to install the Python and Node.js versions pinned in `.tool-versions`. This requires the `python` and `nodejs` plugins.

## CLI

With Python 3.9+, add `export PATH="$HOME/hours:$PATH"` to `~/.bashrc` or `~/.zshrc` and open a new terminal.

```sh
hours          # edit today
hours -1       # edit yesterday
hours tue      # edit Tuesday
hours stats    # browse this week
hours export   # copy this week for Google Sheets
hours --help   # all commands
```

Each day lives in `~/hours/YYYY/MM/DD.md`:

```markdown
- 1h Design review
- 15m Email
```

## Web

Hours defaults to [localhost:8765](http://localhost:8765). For phone access, configure [Tailscale Serve](#private-https-with-tailscale-serve) or another HTTPS proxy **before creating your passkey**. Set `ORIGIN` to the exact browser origin, including any nonstandard port, with no trailing slash.

From the repo root with Node.js 24+:

```sh
npm --prefix web ci && npm --prefix web run build
code=$(openssl rand -hex 32)
echo "$code"
HOURS_SETUP_CODE="$code" npm --prefix web start
```

Follow the **Open Hours** URL in the terminal. Paste the code and create a passkey. **Keep the passkey, discard the code.** Next time, run `npm --prefix web start` with the same `ORIGIN`.

### Private HTTPS with Tailscale Serve

Connect the server and your devices to the same tailnet. On the server, run this before the Web commands above. Follow any prompt to enable HTTPS, then use the hostname Serve prints in place of the example:

```sh
tailscale serve --bg http://127.0.0.1:8765
export ORIGIN=https://hours.example.ts.net
```

Open `https://hours.example.ts.net` even on the server. A passkey created on localhost won’t work on the Tailscale hostname. On each CLI device, use `export HOURS_URL=https://hours.example.ts.net` instead of the localhost line below.

An assistant can use `https://hours.example.ts.net/mcp` only if its MCP client can reach your tailnet. Signing in from a connected browser doesn’t give a hosted assistant like ChatGPT access to your private network.

## Sync

```sh
export HOURS_URL=http://localhost:8765  # or your HTTPS URL
hours login    # match the browser code to your terminal, then approve
hours watch    # sync automatically until Ctrl+C
```

The first sync includes **all dated files** in `~/hours`. Leave `hours watch` running to sync local saves and changes from other devices. It retries after outages. For a one-time sync, run `hours sync` instead.

For conflicts, compare both copies, edit your local file, then run `hours sync --resolve YYYY-MM-DD` in another terminal. Other days keep syncing.

## MCP

Copy **Settings → MCP server URL** into your assistant as a Streamable HTTP connection. Check the callback URL before approving full journal access with your passkey. Revoke access in Settings.

For ChatGPT, use the public HTTPS URL ending in `/mcp`. The Hours web server handles these requests. Watch its stderr (`npm --prefix web start` or your hosting logs) for `[mcp http]`. Match lines by request number. A start with no finish shows where work is pending. A 401 can be part of OAuth discovery. If no start appears, check the URL and reverse proxy first.

For direct browser connections, add the assistant’s trusted origin to `HOURS_MCP_ORIGINS` on the server.

### Example prompts

Once connected, ask your assistant:

- “Log 45 minutes of code review for Acme today.”
- “Change today’s Acme code review from 45 minutes to an hour.”
- “What did I work on yesterday, and how much time did I log?”
- “Make a timesheet for last week with one row per day and a weekly total.”
- “Group this month’s hours by client. List activities without a clear client separately.”

If your assistant supports MCP Apps, each message shows a snapshot in the assistant’s theme. A single day lists activities and times. Longer ranges show daily totals and a range total. Ask by voice or chat to change dates or edit entries. Writes show a short confirmation. Sign-in still uses your browser.

### Activity tools

The web server provides six structured tools. If your assistant still lists `hours_save`, refresh its tool list.

- Read `hours_day(date)` or `hours_range(start, end)` with YYYY-MM-DD dates. Each day includes its revision, entries with IDs, activities, durations and minutes, and a total in minutes. A nonzero `invalid` marks the first line to correct on desktop before editing.
- Pass the date and revision to every write. `hours_add` appends an activity and duration (for example, `45m`). `hours_edit` takes one ID and just the fields to change. `hours_move` takes one ID and a zero-based destination `to`. Only `hours_remove` deletes an activity, by ID.
- Use the IDs from the returned day after each write. IDs expire when the day changes, even after a reorder. If `conflict` is true, nothing was written. Review the returned entries and select the intended activity again before retrying.
