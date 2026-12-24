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

## Web app

Using Hours on your phone too? [Set up HTTPS](web/README.md#hosting) first. Passkeys are tied to the hostname.

To run locally with Node.js 24+, start in the repo root:

```sh
npm --prefix web ci && npm --prefix web run build
code=$(openssl rand -hex 32)
echo "$code"
HOURS_SETUP_CODE="$code" npm --prefix web start
```

Open [localhost:8765](http://localhost:8765), paste the one-time code from your terminal and create a passkey. **Keep the passkey, discard the code.**

Next time, run `npm --prefix web start` and sign in with your passkey.

[Sync desktop Markdown](web/README.md#desktop-sync) · [Connect an assistant (MCP)](web/README.md#mcp) · [API](web/README.md#development-and-api)
