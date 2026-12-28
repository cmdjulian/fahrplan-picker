"""Stand-in for the part of Google Drive and of Google's sign-in that the picker uses.

Tests in Python use FakeDrive directly. The browser tests run this file: it prints its address, takes
orders as JSON at POST /ctl and answers with what is stored.
"""
import contextlib, http.server, json, sys, threading, urllib.parse

SCOPE = "https://www.googleapis.com/auth/drive.appdata"


class FakeDrive:
    def __init__(self):
        self.lock = threading.RLock()
        self.files = {}  # id -> {"name": ..., "revisions": [(id, text), ...]}, oldest first
        self.token, self.renewals, self.grant = "token-0", 0, True
        self.down = False
        self.log, self.forms = [], []
        self.plans, self.count = [], 0
        self.barrier = None
        fake = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def handle_any(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
                with contextlib.suppress(ConnectionError):
                    result = fake.handle(self.headers.get("X-HTTP-Method-Override") or self.command, self.path, body, self.headers)
                    if result is None:  # the connection breaks before the answer
                        return
                    status, answer = result
                    data = (answer if isinstance(answer, str) else json.dumps(answer)).encode()
                    self.send_response(status)
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)

            do_GET = do_POST = do_PATCH = do_DELETE = handle_any

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def __enter__(self):
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()

    # What a test can do

    def config(self):
        """For config.json in the folder of the login."""
        return {"clientId": "test-client", "clientSecret": "test-secret", "api": self.url, "tokenUrl": self.url + "/token", "signInUrl": self.url + "/signin"}

    def login(self, **changes):
        """For google.json, as if the user had signed in."""
        return {"access_token": self.token, "refresh_token": "refresh", "expires_in": 3600, "scope": SCOPE, "until": 4e9} | changes

    def plan(self, verb, part, before=None, answer=None, drop=False, times=1):
        """Changes what happens to the next requests with this verb and this text in the address.
        before is run first. answer replaces the real one. drop does the work and then breaks the connection."""
        self.plans.append({"verb": verb, "part": part, "before": before, "answer": answer, "drop": drop, "times": times})

    def store(self, content, name="picks.json"):
        """Puts a version there without any app."""
        text = content if isinstance(content, str) else json.dumps(content)
        with self.lock:
            file = next((i for i, f in self.files.items() if f["name"] == name), None) or self.create(name)
            return file, self.add(file, text)

    def texts(self):
        """The newest version of every file."""
        with self.lock:
            return [f["revisions"][-1][1] for f in self.files.values()]

    def head(self):
        texts = self.texts()
        return json.loads(texts[0]) if texts else None

    # The service

    def create(self, name):
        self.count += 1
        self.files[f"file{self.count}"] = {"name": name, "revisions": []}
        return f"file{self.count}"

    def add(self, file, text):
        self.count += 1
        self.files[file]["revisions"].append((f"rev{self.count}", text))
        return f"rev{self.count}"

    def handle(self, verb, address, body, headers):
        url = urllib.parse.urlparse(address)
        if url.path == "/ctl":
            return self.control(json.loads(body or "{}"))
        plan = next((p for p in self.plans if p["times"] and p["verb"] == verb and p["part"] in address), None)
        if plan:
            plan["times"] -= 1
            if plan["before"]:
                plan["before"]()
            if plan["answer"]:
                return plan["answer"]
        barrier = self.barrier
        if barrier and verb in ("POST", "PATCH") and "/upload/" in url.path:
            # Both devices have looked at the stored picks by now, and neither has written yet.
            with contextlib.suppress(threading.BrokenBarrierError):
                barrier.wait(10)
                self.barrier = None
        with self.lock:
            self.log.append(f"{verb} {url.path}")
            result = self.serve(verb, url.path, dict(urllib.parse.parse_qsl(url.query)), body, headers)
        return None if plan and plan["drop"] else result

    def serve(self, verb, path, query, body, headers):
        if self.down:
            return 503, "Service unavailable"
        if path == "/token":
            form = dict(urllib.parse.parse_qsl(body))
            self.forms.append(form)
            if not self.grant:
                return 400, {"error": "invalid_grant"}
            self.renewals += 1
            self.token = f"token-{self.renewals}"
            answer = {"access_token": self.token, "expires_in": 3600, "scope": SCOPE}
            return 200, answer | ({"refresh_token": "refresh"} if form["grant_type"] == "authorization_code" else {})
        if headers.get("Authorization") != "Bearer " + self.token:
            return 401, {}
        if path == "/drive/v3/files" and verb == "GET":
            if query.get("spaces") != "appDataFolder":
                return 200, {"files": []}
            files = [{"id": i, "name": f["name"], "headRevisionId": f["revisions"][-1][0]} for i, f in self.files.items()]
            return 200, {"files": files if query.get("orderBy") == "createdTime" else files[::-1]}
        if path == "/upload/drive/v3/files" and verb == "POST":
            edge = headers["Content-Type"].split("boundary=")[1]
            about, text = [part.split("\r\n\r\n", 1)[1].removesuffix("\r\n") for part in body.split("--" + edge)[1:3]]
            about = json.loads(about)
            if about["parents"] != ["appDataFolder"]:
                return 403, {}
            file = self.create(about["name"])
            self.add(file, text)
            return 200, {"id": file}
        file, _, rest = path.partition("/drive/v3/files/")[2].partition("/")
        if file not in self.files:
            return 404, {}
        revisions = self.files[file]["revisions"]
        if verb == "PATCH":
            return 200, {"headRevisionId": self.add(file, body)}
        if verb == "DELETE":
            del self.files[file]
            return 204, ""
        if rest == "revisions":
            return 200, {"revisions": [{"id": i} for i, _ in revisions]}
        text = dict(revisions).get(rest.removeprefix("revisions/"))
        return (404, {}) if text is None else (200, text)

    def control(self, order):
        """revoked: the user has taken the permission back. store: a new version. together: the next two uploads wait for each other, so they surely happen at the same time."""
        with self.lock:
            if "down" in order:
                self.down = order["down"]
            if order.get("revoked"):
                self.token, self.grant = "nobody has this one", False
            if "store" in order:
                self.store(order["store"])
            if order.get("together"):
                self.barrier = threading.Barrier(2)
            return 200, {"texts": self.texts(), "files": len(self.files), "revisions": sum(len(f["revisions"]) for f in self.files.values()), "together": self.barrier is not None}


if __name__ == "__main__":
    with FakeDrive() as drive:
        print(json.dumps({"url": drive.url, "config": drive.config(), "login": drive.login()}), flush=True)
        sys.stdin.read()  # ends together with the test that started it
