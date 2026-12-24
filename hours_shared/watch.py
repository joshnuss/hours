"""Watch dated Markdown files and the journal's existing refresh stream."""
from http.client import HTTPException
import sys
from threading import Event, Thread
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

from . import Client, SyncConflicts, day_files, file_stamp, sync


def listen(client, refresh, stop):
    request = Request(client.url + '/api/events', headers={'Accept': 'text/event-stream'})
    request.add_unredirected_header('Authorization', 'Bearer ' + client.secret)
    while not stop.is_set():
        try:
            # The server sends a refresh on connect and a heartbeat every 15 seconds.
            with urlopen(request, timeout=35) as response:
                for line in response:
                    if stop.is_set():
                        return
                    if line.startswith(b'data:'):
                        refresh.set()
        except (OSError, HTTPException):
            pass  # The next sync checks credentials and reports connectivity errors.
        refresh.set()
        stop.wait(5)


def watch(root):
    client = Client()
    refresh, stop = Event(), Event()
    Thread(target=listen, args=(client, refresh, stop), daemon=True).start()
    print(f'Watching {root} ↔ {client.url}. Press Ctrl+C to stop.', flush=True)
    previous = None
    conflicts = None
    delay = 1
    try:
        while True:
            current = {path: file_stamp(path) for path in day_files(root)}
            if previous != current:
                # Let truncate/write and temporary-file renames settle before publishing.
                previous = current
                refresh.set()
                time.sleep(0.5)
                continue
            if not refresh.wait(1):
                continue
            refresh.clear()
            try:
                sync(root, snapshot=current)
                conflicts = None
            except SyncConflicts as exc:
                if str(exc) != conflicts:
                    conflicts = str(exc)
                    print(conflicts, file=sys.stderr)
            except (URLError, ConnectionError, TimeoutError, HTTPException, BlockingIOError) as exc:
                print(f'{exc}. Retrying in {delay}s.', file=sys.stderr)
                time.sleep(delay)
                delay = min(delay * 2, 30)
                refresh.set()
                continue
            delay = 1
            sys.stdout.flush()
    finally:
        stop.set()
