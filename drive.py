"""Keeps the picks in the app's hidden folder in the user's Google Drive, for the picker in a browser.

Works like shared/.../Drive.kt and desktop/.../DesktopLogin.kt. The page combines the changes of several devices.
"""
import base64, hashlib, http.server, json, os, secrets, threading, time, urllib.error, urllib.parse, urllib.request, webbrowser

SCOPE = "https://www.googleapis.com/auth/drive.appdata"
CONFIG = {
    "clientId": "338384309285-g4di85p6t0agorrlbhp6b8nc8fsir45e.apps.googleusercontent.com",
    "clientSecret": "",
    "signInUrl": "https://accounts.google.com/o/oauth2/v2/auth",
    "tokenUrl": "https://oauth2.googleapis.com/token",
    "api": "https://www.googleapis.com",
}
NAME, EDGE, TYPE = "picks.json", "picks-boundary-5f3c", "application/json; charset=UTF-8"
LOST = "lost"  # in place of a revision: these picks are an overwritten version, not the newest one

class Problem(Exception):
    pass

def request(verb, url, body=None, headers=None):
    """Returns (status, answer)."""
    r = urllib.request.Request(url, data=body.encode() if body is not None else None, method=verb, headers=headers or {})
    try:
        with urllib.request.urlopen(r, timeout=20) as answer:
            status, text = answer.status, answer.read()
    except urllib.error.HTTPError as e:
        status, text = e.code, e.read()
    except OSError as e:
        raise Problem("No connection.") from e
    try:
        return status, json.loads(text or b"{}")
    except ValueError:
        return status, {}

class Drive:
    def __init__(self, home):
        """home must not be the served folder, because it holds the login."""
        self.found = None  # the file the last fetched picks came from
        self.home, self.lock, self.waiting, self.error = home, threading.RLock(), None, None
        self.config = CONFIG | (self.read("config.json") or {})

    def read(self, name):
        try:
            with open(os.path.join(self.home, name)) as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def write(self, name, data):
        os.makedirs(self.home, mode=0o700, exist_ok=True)
        target = os.path.join(self.home, name)
        with self.lock:
            with open(os.open(target + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
                json.dump(data, f)
            os.replace(target + ".new", target)

    def remove(self, name):
        try:
            os.remove(os.path.join(self.home, name))
        except FileNotFoundError:
            pass

    @property
    def signed_in(self):
        return os.path.exists(os.path.join(self.home, "google.json"))

    def account(self):
        return {"ready": bool(self.config["clientSecret"]), "signedIn": self.signed_in, "error": self.error}

    # Signing in: Google hands the result back to a short-lived address on this computer.

    def sign_in(self):
        with self.lock:
            if self.waiting:
                self.waiting.shutdown()
            state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
            drive = self

            class Back(http.server.BaseHTTPRequestHandler):
                def log_message(self, *args):
                    pass

                def do_GET(self):
                    query = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(self.path).query))
                    mine = query.get("state") == state
                    error = drive.finish(query, verifier, back) if mine else "This sign-in is no longer valid."
                    text = error or "You are signed in. You can close this window and go back to the picker."
                    page = f"<!doctype html><meta charset=utf-8><title>Talk picker</title><body style='background:#001300;color:#ebedf0;font:20px system-ui;padding:15vh 10vw'><h1>{text}</h1>".encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(page)))
                    self.end_headers()
                    self.wfile.write(page)
                    if mine:
                        threading.Thread(target=server.shutdown, daemon=True).start()

            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Back)
            back = f"http://127.0.0.1:{server.server_port}"
            self.waiting = server

            def serve():
                with server:
                    server.serve_forever()
                with self.lock:
                    if self.waiting is server:
                        self.waiting = None
            threading.Thread(target=serve, daemon=True).start()
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        webbrowser.open(self.config["signInUrl"] + "?" + urllib.parse.urlencode({
            "client_id": self.config["clientId"], "redirect_uri": back, "response_type": "code", "scope": SCOPE, "state": state,
            "code_challenge": challenge, "code_challenge_method": "S256", "access_type": "offline", "prompt": "consent select_account",
        }))

    def finish(self, query, verifier, back):
        """Returns what went wrong, or None."""
        self.error = "The sign-in was cancelled."
        if "code" in query:
            try:
                answer = self.post(code=query["code"], code_verifier=verifier, grant_type="authorization_code", redirect_uri=back)
            except Problem:
                answer = {}
            if "refresh_token" not in answer:
                self.error = "Google did not complete the sign-in."
            elif SCOPE not in answer.get("scope", "").split():
                self.error = "Google Drive was not allowed. Please sign in again and tick the box."
            else:
                self.remove("picks-synced.json")  # nothing is known yet about the stored picks
                self.keep(answer)
                self.error = None
        return self.error

    def sign_out(self):
        self.remove("google.json")
        self.remove("picks-synced.json")
        self.error = None

    def post(self, **fields):
        fields |= {"client_id": self.config["clientId"], "client_secret": self.config["clientSecret"]}
        return request("POST", self.config["tokenUrl"], urllib.parse.urlencode(fields))[1]

    def keep(self, answer):
        self.write("google.json", answer | {"until": time.time() + answer["expires_in"]})

    def token(self, rejected=None):
        with self.lock:
            kept = self.read("google.json")
            if not kept:
                raise Problem("Please sign in with Google.")
            if kept["access_token"] != rejected and kept["until"] > time.time() + 60:
                return kept["access_token"]
            answer = self.post(grant_type="refresh_token", refresh_token=kept["refresh_token"])
            if answer.get("error") == "invalid_grant":
                self.sign_out()
                self.error = "Your Google sign-in has ended. Please sign in again."
                raise Problem(self.error)
            if "access_token" not in answer:
                raise Problem("Google did not renew the sign-in.")
            self.keep({"refresh_token": kept["refresh_token"]} | answer)
            return answer["access_token"]

    # The stored picks

    def answer(self, op, body="", tag=""):
        """Carries out one step of the page's sync."""
        try:
            if op == "get":
                return self.fetch()
            if op == "put":
                return {"saved": self.put(json.loads(body), tag)}
            if op == "base":
                self.write("picks-synced.json", json.loads(body))
                # From now on the synced copy belongs to this file, also if this device never uploads anything.
                if self.found:
                    self.write("drive.json", {"file": self.found})
                return {}
            return {"error": "Unknown request."}
        except Problem as e:
            return {"error": str(e)}

    def call(self, verb, path, body=None, kind=TYPE):
        def send(token):
            headers = {"Authorization": "Bearer " + token} | ({"Content-Type": kind} if body is not None else {})
            return request(verb, self.config["api"] + path, body, headers)
        token = self.token()
        status, answer = send(token)
        return send(self.token(rejected=token)) if status == 401 else (status, answer)

    def good(self, result):
        status, answer = result
        if status == 200:
            return answer
        raise Problem("Google Drive refused access. Please sign in again." if status == 403 else f"Google Drive answered with error {status}.")

    def find(self):
        """The oldest file counts, in case two devices created one at the same time."""
        files = self.good(self.call("GET", "/drive/v3/files?spaces=appDataFolder&orderBy=createdTime&fields=files(id,name,headRevisionId)"))["files"]
        return next(((f["id"], f["headRevisionId"]) for f in files if f["name"] == NAME), None)

    def fetch(self):
        found = self.find()
        if not found:
            return {"state": None, "tag": None, "base": None, "stale": False}
        file, revision = found
        self.found = file
        seen = self.read("drive.json") or {}
        known = seen.get("file") == file
        if known and "check" in seen:
            seen = self.check(file, seen)
        # A change of another device that this one has overwritten by accident is combined first, see put.
        wanted = known and seen.get("lost") or revision
        result = self.call("GET", f"/drive/v3/files/{file}/revisions/{wanted}?alt=media")
        if result[0] == 404 and wanted != revision:
            self.write("drive.json", {"file": file})
            return self.fetch()
        state = self.good(result)
        if not isinstance(state, dict) or not isinstance(state.get("picks"), dict):
            raise Problem("The copy in Google Drive is damaged.")
        return {"state": state, "tag": f"{file}:{LOST if wanted != revision else revision}", "base": self.read("picks-synced.json") if known else None, "stale": wanted != revision}

    def put(self, state, tag):
        """Returns False if the stored picks are no longer the ones with this tag."""
        text = json.dumps(state)
        if not tag:
            return self.create(state, text)
        file, revision = tag.split(":")
        if revision == LOST:
            # The overwritten change is part of the picks here now. The newest version still has to be looked at.
            self.write("drive.json", {"file": file})
            return False
        if self.find() != (file, revision):
            return False
        # Noted before the upload, so it is not forgotten if the connection breaks.
        self.write("drive.json", {"file": file, "check": revision})
        result = self.call("PATCH", f"/upload/drive/v3/files/{file}?uploadType=media&fields=headRevisionId", text)
        if result[0] == 404:
            return False
        mine = self.good(result)["headRevisionId"]
        # Drive cannot refuse to overwrite a newer version, but it lists all of them. If another device was faster,
        # its version is right before this one. It is then read again and combined.
        seen = {"file": file, "check": revision, "mine": mine}
        self.write("drive.json", seen)
        if "lost" in self.check(file, seen):
            return False
        self.write("picks-synced.json", state)
        return True

    def check(self, file, seen):
        """Finds out whether the last upload has overwritten a version nobody here has seen."""
        revisions = self.good(self.call("GET", f"/drive/v3/files/{file}/revisions?pageSize=1000&fields=revisions(id)"))["revisions"]
        ids, before, mine = [r["id"] for r in revisions], seen["check"], seen.get("mine")
        if mine in ids:
            last = ids[ids.index(mine) - 1] if ids[0] != mine else before
        else:
            # It is not known whether the upload arrived. If there are several new versions, the first may be the overwritten one.
            new = ids[ids.index(before) + 1:] if before in ids else []
            last = new[0] if len(new) > 1 else before
        seen = {"file": file} | ({"lost": last} if last != before else {})
        self.write("drive.json", seen)
        return seen

    def create(self, state, text):
        if self.find():
            return False
        about, part = json.dumps({"name": NAME, "parents": ["appDataFolder"]}), f"\r\nContent-Type: {TYPE}\r\n\r\n"
        body = f"--{EDGE}{part}{about}\r\n--{EDGE}{part}{text}\r\n--{EDGE}--"
        made = self.good(self.call("POST", "/upload/drive/v3/files?uploadType=multipart&fields=id", body, f"multipart/related; boundary={EDGE}"))["id"]
        if (self.find() or [None])[0] != made:
            self.call("DELETE", f"/drive/v3/files/{made}")
            return False
        self.write("drive.json", {"file": made})
        self.write("picks-synced.json", state)
        return True
