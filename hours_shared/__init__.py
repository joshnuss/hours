"""HTTP client shared by the desktop journal and MCP tools."""
import datetime as dt
import fcntl
import json
import os
import tempfile
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def check_date(value):
    if dt.date.fromisoformat(value).isoformat() != value:
        raise ValueError('Expected YYYY-MM-DD')
    return value


def token():
    secret = os.getenv('HOURS_TOKEN', '')
    if not secret or not secret.isascii() or not secret.isprintable() or ' ' in secret:
        raise ValueError('Set HOURS_TOKEN to a random token without spaces.')
    return secret


class Conflict(ValueError):
    def __init__(self, day):
        self.day = day
        super().__init__(f"Concurrent change to {day['date']}")


class Client:
    def __init__(self):
        self.url = os.getenv('HOURS_URL', '').rstrip('/')
        url = urlsplit(self.url)
        loopback = url.scheme == 'http' and url.hostname in ('localhost', '127.0.0.1', '::1')
        if (url.username is not None or url.query or url.fragment or not url.hostname
                or (url.scheme != 'https' and not loopback)):
            raise ValueError('Set HOURS_URL to an HTTPS server or http://127.0.0.1:8765.')
        self.secret = token()

    def request(self, suffix='', body=None):
        req = Request(self.url + '/api/days' + suffix,
                      data=json.dumps(body, ensure_ascii=False).encode() if body else None,
                      method='PUT' if body else 'GET', headers={'Content-Type': 'application/json'})
        req.add_unredirected_header('Authorization', 'Bearer ' + self.secret)
        try:
            with urlopen(req, timeout=15) as response:
                return json.load(response)
        except HTTPError as exc:
            with exc:
                if exc.code == 409:
                    raise Conflict(json.load(exc)) from exc
                raise ValueError(f'Hours server: {exc.code} {exc.reason}') from exc

    def save(self, date, markdown, revision):
        return self.request('/' + check_date(date), dict(markdown=markdown, revision=revision))


def install(path, content, previous, state):
    # Keep the original inode: an editor may still be writing to it during a pull.
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=state, delete=False) as tmp:
        tmp.write(content.encode())
    if previous is not None:
        backup = tempfile.mkdtemp(prefix=f'backup-{path.parent.parent.name}-{path.parent.name}-', dir=state)
        old = path.rename(os.path.join(backup, path.name))
        if old.read_bytes() != previous.encode():
            os.link(old, path)
            raise ValueError(f'{path} changed during sync. Original saved in {backup}. Retry sync.')
    os.link(tmp.name, path)
    os.unlink(tmp.name)


def exchange(client, path, day, base, state, resolve):
    date = day['date']
    local = path.read_bytes().decode() if path.exists() else None
    if resolve:
        if local is None or 'conflict' not in base:
            raise ValueError(f'No local conflict for {date}')
        saved = client.save(date, local, base['conflict'])
        print(f'Resolved {date}')
        return saved
    if day['revision']:
        if local == day['markdown']:
            return day
        if local is None or local == base.get('markdown'):
            install(path, day['markdown'], local, state)
            print(f'Pulled {date}')
            return day
        if day['revision'] != base.get('revision') or day['markdown'] != base.get('markdown'):
            raise Conflict(day)
    if local is None:
        raise ValueError(f'{path} disappeared during sync. Retry sync.')
    saved = client.save(date, local, day['revision'])
    print(f'Pushed {date}')
    return saved


def sync(root, resolve=None):
    client = Client()
    state = root / '.hours-sync'
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    if state.is_symlink():
        raise ValueError('Refusing symlinked sync directory')
    with (state / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        origin = state / 'origin'
        if origin.exists() and origin.read_text() != client.url:
            raise ValueError('This directory syncs to another server. Check HOURS_URL or use a new HOURS_DIR.')
        if resolve:
            remote = {check_date(resolve): {'date': resolve}}
        else:
            remote = {check_date(d['date']): d for d in client.request()['days']}
            if not origin.exists():
                origin.write_text(client.url)
            for path in root.glob('[0-9][0-9][0-9][0-9]/[0-9][0-9]/[0-9][0-9].md'):
                date = check_date('-'.join(path.relative_to(root).with_suffix('').parts))
                remote.setdefault(date, dict(date=date, revision=0, markdown=''))
        conflicts = []
        for date, day in sorted(remote.items()):
            path = root / date[:4] / date[5:7] / (date[8:] + '.md')
            if path.resolve() != path:
                raise ValueError(f'Refusing symlink: {path}')
            meta = state / (date + '.json')
            base = json.loads(meta.read_text()) if meta.exists() else {}
            try:
                result = exchange(client, path, day, base, state, resolve)
                if base == result:
                    continue
                base = result
            except Conflict as exc:
                base['conflict'] = exc.day['revision']
                copy = state / f"{date}.remote-{base['conflict']}.md"
                if not copy.exists():
                    with copy.open('xb') as output:
                        output.write(exc.day['markdown'].encode())
                conflicts.append(f'Compare {path} with {copy}, then run hours sync --resolve {date}')
            with tempfile.NamedTemporaryFile(mode='w', dir=state, delete=False) as tmp:
                json.dump(base, tmp)
            os.replace(tmp.name, meta)
        if conflicts:
            raise ValueError('Conflicts:\n' + '\n'.join(conflicts))
