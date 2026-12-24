"""HTTP client shared by the desktop journal and MCP tools."""
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import tempfile
import time
import webbrowser
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def check_date(value):
    if dt.date.fromisoformat(value).isoformat() != value:
        raise ValueError('Expected YYYY-MM-DD')
    return value


def origin():
    value = os.getenv('HOURS_URL', '').rstrip('/')
    url = urlsplit(value)
    if (not url.hostname or url.username is not None or url.path or url.query or url.fragment
            or not re.fullmatch(r'[\w.\-]+(?::\d+)?', url.netloc, re.ASCII)
            or not (url.scheme == 'https' or (url.scheme == 'http' and url.hostname == 'localhost'))):
        raise ValueError('Set HOURS_URL to an HTTPS origin or http://localhost:8765.')
    return value


def credential_path(url):
    config = Path(os.getenv('XDG_CONFIG_HOME') or Path.home() / '.config')
    return config / 'hours' / hashlib.sha256(url.encode()).hexdigest()


def device_request(url, action, body, token=None):
    req = Request(url + '/api/auth/device/' + action, data=json.dumps(body).encode(),
                  headers={'Content-Type': 'application/json'})
    if token:
        req.add_unredirected_header('Authorization', 'Bearer ' + token)
    try:
        with urlopen(req, timeout=15) as response:
            return json.load(response)
    except HTTPError as exc:
        with exc:
            if action == 'logout' and exc.code == 401:
                return  # Already revoked in the browser.
            if exc.code == 409:
                raise ValueError(f'Set up your passkey at {url} first.') from exc
            raise ValueError(f'Hours {action}: {exc.code} {exc.reason}') from exc


def login():
    url = origin()
    path = credential_path(url)
    if path.exists():
        raise ValueError('This device already has a login. Run hours logout before signing in again.')
    name = re.sub(r'[^a-zA-Z0-9._-]', '-', socket.gethostname())[:64] or 'Hours CLI'
    device = device_request(url, 'start', {'name': name})
    if not re.fullmatch(r'[\w-]{43}', device.get('id', ''), re.ASCII) or not re.fullmatch(r'[0-9]{6}', device.get('code', '')):
        raise ValueError('Invalid device request')
    link = f"{url}/cli?device={device['id']}"
    print(f"Open {link}\nApprove only if the code matches: {device['code']}", flush=True)
    deadline = time.monotonic() + 300
    webbrowser.open(link)
    while time.monotonic() < deadline:
        result = device_request(url, 'poll', {'id': device['id'], 'pollSecret': device['pollSecret']})
        if result.get('pending'):
            time.sleep(2)
            continue
        if not re.fullmatch(r'[\w-]{43}', result.get('token', ''), re.ASCII):
            raise ValueError('Invalid device credential')
        path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as output:
            output.write(result['token'])
        print(f'Signed in to {url}.')
        return
    raise ValueError('Approval expired. Run hours login again.')


def logout():
    url = origin()
    path = credential_path(url)
    if path.exists():
        device_request(url, 'logout', {}, path.read_text())
        path.unlink()
    print(f'Signed out of {url}.')


class Conflict(ValueError):
    def __init__(self, day):
        self.day = day
        super().__init__(f"Concurrent change to {day['date']}")


class SyncConflicts(ValueError):
    pass


class Client:
    def __init__(self):
        self.url = origin()
        try:
            self.secret = credential_path(self.url).read_text()
        except FileNotFoundError as exc:
            raise ValueError('Run hours login to approve this device.') from exc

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
                if exc.code == 401:
                    raise ValueError('Hours server: 401. Run hours logout and hours login again.') from exc
                if exc.code == 429 or exc.code >= 500:
                    raise ConnectionError(f'Hours server: {exc.code} {exc.reason}') from exc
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


def exchange(client, path, local, day, base, state, resolve):
    date = day['date']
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


def day_files(root):
    return root.glob('[0-9][0-9][0-9][0-9]/[0-9][0-9]/[0-9][0-9].md')


def file_stamp(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    return info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def sync(root, resolve=None, *, snapshot=None):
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
            for path in day_files(root):
                date = check_date('-'.join(path.relative_to(root).with_suffix('').parts))
                remote.setdefault(date, dict(date=date, revision=0, markdown=''))
        conflicts = []
        for date, day in sorted(remote.items()):
            path = root / date[:4] / date[5:7] / (date[8:] + '.md')
            if path.resolve() != path:
                raise ValueError(f'Refusing symlink: {path}')
            meta = state / (date + '.json')
            base = json.loads(meta.read_text()) if meta.exists() else {}
            if not resolve and 'conflict' in base:
                # Keep --resolve pinned to the copy the user is reviewing.
                conflicts.append((path, date, base['conflict']))
                continue
            try:
                content = path.read_bytes()
            except FileNotFoundError:
                content = None
            if snapshot is not None and file_stamp(path) != snapshot.get(path):
                # The editor changed this file during the scan. Wait for the next pass.
                continue
            local = content.decode() if content is not None else None
            try:
                result = exchange(client, path, local, day, base, state, resolve)
                if base == result:
                    continue
                base = result
            except Conflict as exc:
                base['conflict'] = exc.day['revision']
                copy = state / f"{date}.remote-{base['conflict']}.md"
                if not copy.exists():
                    with copy.open('xb') as output:
                        output.write(exc.day['markdown'].encode())
                conflicts.append((path, date, base['conflict']))
            with tempfile.NamedTemporaryFile(mode='w', dir=state, delete=False) as tmp:
                json.dump(base, tmp)
            os.replace(tmp.name, meta)
        if conflicts:
            raise SyncConflicts('Conflicts:\n' + '\n'.join(
                f'Compare {path} with {state}/{date}.remote-{revision}.md, then run hours sync --resolve {date}'
                for path, date, revision in conflicts))
