#!/usr/bin/env python3
"""Serve the picker on this computer only and keep the picks in picks.json."""
import base64, functools, http.server, json, os, re, shutil, subprocess, sys, threading, time, urllib.request
ROOT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8040
# Fixed addresses the page's /latest.json and /workshops-latest.json are fetched from.
SOURCE = sys.argv[3] if len(sys.argv) > 3 else "https://cfp.cccv.de/40c3/schedule/export/schedule.json"
WORKSHOPS = sys.argv[4] if len(sys.argv) > 4 else "https://api.events.ccc.de/congress/2026/schedule.json"
FEEDS = {"/latest.json": {"url": SOURCE, "at": 0.0, "body": b""}, "/workshops-latest.json": {"url": WORKSHOPS, "at": 0.0, "body": b""}}
lock = threading.Lock()
HOSTS = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}

class GitHubError(Exception):
    pass

def config():
    """sync.json holds the defaults, sync.local.json what was chosen on this computer."""
    found = {}
    for name in ("sync.json", "sync.local.json"):
        try:
            with open(os.path.join(ROOT, name)) as f:
                found |= json.load(f)
        except (OSError, ValueError):
            pass
    return found

def gh(*args, body=None, repo=None):
    """Call the GitHub API with the login of the gh command. Returns (status, answer)."""
    path = f"repos/{repo}" if repo else f"repos/{config().get('repo')}/contents/picks.json"
    try:
        run = subprocess.run(["gh", "api", "--include", path, *args], input=body, capture_output=True, text=True, timeout=30)
        head, _, text = run.stdout.replace("\r\n", "\n").partition("\n\n")
        status = int(head.split()[1])
        return status, json.loads(text or "{}")
    except (OSError, subprocess.TimeoutExpired, ValueError, IndexError) as e:
        raise GitHubError from e

def valid(state):
    return isinstance(state, dict) and isinstance(state.get("picks"), dict)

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

    def read_shared(self):
        """The copy on GitHub, its version, and the copy both sides last agreed on."""
        try:
            status, found = gh()
            if status not in (200, 404):
                raise GitHubError
            state = json.loads(base64.b64decode(found["content"])) if status == 200 else None
            if status == 200 and not valid(state):
                raise GitHubError
        except (GitHubError, KeyError, ValueError):
            return self.send_error(502)
        try:
            with open(os.path.join(ROOT, "picks-synced.json")) as f:
                base = json.load(f)
        except (OSError, ValueError):
            base = None
        self.answer({"state": state, "tag": found.get("sha"), "base": base})

    def write_shared(self, state, tag):
        body = {"message": "Update picks from the computer", "content": base64.b64encode(json.dumps(state, indent=1).encode()).decode()}
        if tag:
            body["sha"] = tag
        try:
            status, _ = gh("--method", "PUT", "--input", "-", body=json.dumps(body))
        except GitHubError:
            return self.send_error(502)
        if status in (409, 422):  # changed on GitHub in the meantime
            return self.send_error(409)
        if status not in (200, 201):
            return self.send_error(502)
        replace("picks-synced.json", state)
        self.send_response(204)
        self.end_headers()

    def set_repo(self, repo):
        try:
            status, found = gh(repo=repo)
        except GitHubError:
            return self.send_error(502)
        if status != 200 or not found.get("permissions", {}).get("push"):
            return self.send_error(404)
        if repo != config().get("repo"):
            # What was last agreed on belongs to the old repository.
            if os.path.exists(os.path.join(ROOT, "picks-synced.json")):
                os.remove(os.path.join(ROOT, "picks-synced.json"))
            replace("sync.local.json", {"repo": repo})
        self.answer({"repo": repo, "private": found.get("private", False)})

    def do_GET(self):
        if self.path == "/sync-config":
            return self.answer({"repo": config().get("repo", "")}) if self.headers.get("Host") in HOSTS else self.send_error(403)
        if self.path == "/sync":
            return self.read_shared() if self.headers.get("Host") in HOSTS else self.send_error(403)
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

    def do_PUT(self):
        # Only the picker's own page may write, not other sites open in the browser.
        origin = self.headers.get("Origin", "").removeprefix("http://")
        size = int(self.headers.get("Content-Length") or 0)
        if self.path not in ("/picks.json", "/sync", "/sync-base", "/sync-config") or origin not in HOSTS or self.headers.get("Host") not in HOSTS or not 0 < size < 400_000:
            return self.send_error(403)
        try:
            data = json.loads(self.rfile.read(size))
        except ValueError:
            return self.send_error(400)
        if self.path == "/sync-config":
            repo = data.get("repo") if isinstance(data, dict) else None
            return self.set_repo(repo) if isinstance(repo, str) and re.fullmatch(r"[\w.-]+/[\w.-]+", repo, re.ASCII) else self.send_error(400)
        shared = self.path != "/picks.json"
        if not isinstance(data, dict) or not valid(data.get("state") if shared else data):
            return self.send_error(400)
        if self.path == "/sync":
            return self.write_shared(data["state"], data.get("tag"))
        if shared:
            replace("picks-synced.json", data["state"])
            self.send_response(204)
            return self.end_headers()
        target = os.path.join(ROOT, "picks.json")
        # Keep the previous version of every change, so picks can always be restored.
        if os.path.exists(target):
            history = os.path.join(ROOT, "picks-history")
            os.makedirs(history, exist_ok=True)
            shutil.copy2(target, os.path.join(history, f"picks-{time.time_ns()}.json"))
        replace("picks.json", data)
        self.send_response(204)
        self.end_headers()

http.server.ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Handler, directory=ROOT)).serve_forever()
