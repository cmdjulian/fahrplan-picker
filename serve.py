#!/usr/bin/env python3
"""Serve the picker on this computer only and keep the picks in picks.json."""
import functools, http.server, json, os, shutil, sys, threading, time, urllib.request
from drive import Drive
ROOT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8040
# Fixed addresses the page's /latest.json and /workshops-latest.json are fetched from.
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "event.json")) as f:
    EVENT = json.load(f)
SOURCE = sys.argv[3] if len(sys.argv) > 3 else EVENT["schedule"]
WORKSHOPS = sys.argv[4] if len(sys.argv) > 4 else EVENT["workshops"]
FEEDS = {"/latest.json": {"url": SOURCE, "at": 0.0, "body": b""}, "/workshops-latest.json": {"url": WORKSHOPS, "at": 0.0, "body": b""}}
lock = threading.Lock()
saving = threading.Lock()
# Holds the Google login, so it must stay outside of the served folder.
drive = Drive(os.environ.get("FAHRPLAN_HOME") or os.path.expanduser("~/.config/fahrplan-picker"))
HOSTS = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}

def valid(state):
    return isinstance(state, dict) and isinstance(state.get("picks"), dict)

def stored_time(target):
    try:
        with open(target) as f:
            return json.load(f).get("at") or 0
    except (OSError, ValueError, AttributeError):
        return 0

def replace(name, data):
    target = os.path.join(ROOT, name)
    with open(target + ".new", "w") as f:
        json.dump(data, f, indent=1)
    os.replace(target + ".new", target)

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def answer(self, data):
        body = json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get("Host") not in HOSTS:
            return self.send_error(403)
        if self.path == "/app":
            return self.answer({"desktop": True, "browser": True, "account": drive.account(), "update": None})
        cache = FEEDS.get(self.path)
        if cache is None:
            return super().do_GET()
        with lock:
            if time.time() - cache["at"] > 120:
                try:
                    with urllib.request.urlopen(cache["url"], timeout=20) as r:
                        body = r.read(32_000_000)
                    json.loads(body)["schedule"]
                    cache.update(at=time.time(), body=body)
                except (OSError, ValueError, KeyError, TypeError):
                    return self.send_error(502, "Schedule not available")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(cache["body"])))
        self.end_headers()
        self.wfile.write(cache["body"])

    def do_HEAD(self):
        if self.headers.get("Host") not in HOSTS:
            return self.send_error(403)
        super().do_HEAD()

    def do_POST(self):
        self.do_PUT()

    def do_PUT(self):
        # Only the picker's own page may write, not other sites open in the browser.
        origin = self.headers.get("Origin", "").removeprefix("http://")
        size = int(self.headers.get("Content-Length") or 0)
        if (self.command, self.path) not in (("PUT", "/picks.json"), ("POST", "/app")) or origin not in HOSTS or self.headers.get("Host") not in HOSTS or not 0 < size < 1_000_000:
            return self.send_error(403)
        try:
            data = json.loads(self.rfile.read(size))
        except ValueError:
            return self.send_error(400)
        if self.path == "/app":
            return self.app(data)
        if not valid(data):
            return self.send_error(400)
        target = os.path.join(ROOT, "picks.json")
        with saving:
            # The page says which version it has seen. If another window was faster, it has to combine both first.
            if self.headers.get("X-Was") not in (None, str(stored_time(target))):
                return self.send_error(409)
            # Keep the previous version of every change, so picks can always be restored.
            if os.path.exists(target):
                history = os.path.join(ROOT, "picks-history")
                os.makedirs(history, exist_ok=True)
                shutil.copy2(target, os.path.join(history, f"picks-{time.time_ns()}.json"))
            replace("picks.json", data)
        self.send_response(204)
        self.end_headers()

    def app(self, data):
        """What the page asks of the app around it. Updates and opening links are only needed in the Mac app."""
        op, args = data.get("op"), data.get("a", [])
        if op == "cloud":
            return self.answer(drive.answer(*args))
        if op == "signIn":
            drive.sign_in()
        elif op == "signOut":
            drive.sign_out()
        self.answer({})

http.server.ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Handler, directory=ROOT)).serve_forever()
