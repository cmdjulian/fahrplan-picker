"""The real serve.py in its own folder and on its own port."""
import http.client, json, os, socket, subprocess, sys, threading, time, unittest
from support import REPO, TempCase, plan, write
from fake_drive import FakeDrive


def free_port():
    while True:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        if port not in (8040, 8047):  # the picker may really be in use there
            return port


class ServeCase(TempCase):
    def setUp(self):
        super().setUp()
        self.root, self.home = self.tmp / "root", self.tmp / "home"
        self.root.mkdir()
        self.home.mkdir()
        write(self.root / "index.html", "the page")
        write(self.tmp / "outside.json", "outside")
        self.google = FakeDrive()
        self.enterContext(self.google)
        write(self.home / "config.json", self.google.config())
        write(self.home / "google.json", self.google.login())
        self.feed = self.tmp / "feed.json"
        self.port = free_port()
        env = {k: v for k, v in os.environ.items() if not k.lower().endswith("_proxy")}
        env |= {"FAHRPLAN_HOME": str(self.home), "BROWSER": "true", "http_proxy": "http://127.0.0.1:9", "https_proxy": "http://127.0.0.1:9", "no_proxy": "127.0.0.1"}
        self.server = subprocess.Popen([sys.executable, "-B", str(REPO / "serve.py"), str(self.root), str(self.port), self.feed.as_uri(), self.feed.as_uri()], env=env, stderr=subprocess.DEVNULL)
        self.addCleanup(self.server.wait)
        self.addCleanup(self.server.kill)
        for _ in range(200):
            try:
                socket.create_connection(("127.0.0.1", self.port), 1).close()
                break
            except OSError:
                time.sleep(0.05)
        self.assertIsNone(self.server.poll())

    def ask(self, verb, path, body=None, **headers):
        """Sends the path exactly as given. Returns (status, text), and status 0 if the server hangs up."""
        headers = {"Host": f"127.0.0.1:{self.port}"} | ({} if body is None else {"Origin": f"http://127.0.0.1:{self.port}"}) | headers
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        try:
            c.request(verb, path, body, {k: v for k, v in headers.items() if v is not None})
            answer = c.getresponse()
            return answer.status, answer.read().decode(errors="replace")
        except (http.client.RemoteDisconnected, ConnectionError):
            return 0, ""
        finally:
            c.close()

    def save(self, state, **headers):
        return self.ask("PUT", "/picks.json", state if isinstance(state, (str, bytes)) else json.dumps(state), **headers)[0]

    def app(self, op, *a, **headers):
        status, text = self.ask("POST", "/app", json.dumps({"op": op, "a": a}), **headers)
        return json.loads(text) if status == 200 else status

    def picks(self):
        return json.loads((self.root / "picks.json").read_text())

    def history(self):
        """Every earlier version, oldest first."""
        return [json.loads(p.read_text()) for p in sorted((self.root / "picks-history").glob("*.json"))]


class Picks(ServeCase):
    def test_are_saved_and_every_version_is_kept(self):
        self.assertEqual(self.ask("GET", "/picks.json")[0], 404)
        versions = [plan("t1", at=5), plan("t1", "tä☕", at=6), plan(at=2)]
        for state in versions:
            self.assertEqual(self.save(state), 204)
            self.assertEqual(json.loads(self.ask("GET", "/picks.json")[1]), state)
        # Even an older or empty plan that gets through can be undone.
        self.assertEqual(self.history(), versions[:2])

    def test_damaged_requests_change_nothing(self):
        self.save(plan("t1"))
        for body in ('{"picks": {"t1": "g', "[]", "null", "{}", '{"picks": []}', '{"picks": null}', b"\xff\xfe", ""):
            with self.subTest(body=body[:20]):
                self.assertIn(self.save(body), (400, 403))
        # Refused without reading it, so the answer can get lost on the way.
        self.assertIn(self.save(json.dumps(plan("t2")) + " " * 1_000_000), (403, 0))
        self.assertEqual(self.picks(), plan("t1"))
        self.assertFalse((self.root / "picks-history").exists())

    def test_damaged_file_is_kept_when_it_is_replaced(self):
        write(self.root / "picks.json", '{"picks": {"t1": "g')
        self.assertEqual(self.ask("GET", "/picks.json"), (200, '{"picks": {"t1": "g'))
        self.assertEqual(self.save(plan("t2")), 204)
        self.assertEqual([p.read_text() for p in (self.root / "picks-history").iterdir()], ['{"picks": {"t1": "g'])

    def test_picks_based_on_an_outdated_version_are_refused(self):
        self.assertEqual(self.save(plan("t1", "t2", at=5000), **{"X-Was": "0"}), 204)
        for seen in ("0", "4999"):
            self.assertEqual(self.save(plan("t1", "t3", at=6000), **{"X-Was": seen}), 409)
        self.assertEqual(self.picks(), plan("t1", "t2", at=5000))
        self.assertEqual(self.save(plan("t1", "t2", "t3", at=6000), **{"X-Was": "5000"}), 204)

    def test_writes_at_the_same_time(self):
        problems = []

        def window(number):
            for i in range(25):
                if self.save(plan(*(f"t{n}" for n in range(60 * number)), at=number * 100 + i)) != 204:
                    problems.append("not saved")
                try:
                    json.loads(self.ask("GET", "/picks.json")[1])
                except ValueError:
                    problems.append("damaged")
        threads = [threading.Thread(target=window, args=(n,)) for n in (1, 2, 3, 4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(problems, [])

    def test_schedule_that_does_not_load(self):
        for content in (None, "{", "[]", "{}"):
            with self.subTest(content=content):
                if content:
                    write(self.feed, content)
                self.assertEqual(self.ask("GET", "/latest.json")[0], 502)
        write(self.feed, {"schedule": {}})
        self.assertEqual(self.ask("GET", "/latest.json"), (200, '{"schedule": {}}'))


class Strangers(ServeCase):
    def setUp(self):
        super().setUp()
        self.save(plan("t1"))

    def test_other_origins_may_not_write(self):
        me = f"127.0.0.1:{self.port}"
        for origin in (None, "", "null", "https://example.org", "http://example.org", f"https://{me}", f"http://{me}.example.org", f"http://example.org:{self.port}", "http://127.0.0.1", f"http://127.0.0.1:{self.port + 1}", f"http://{me}@example.org"):
            with self.subTest(origin=origin):
                self.assertEqual(self.save(plan("t2"), Origin=origin), 403)
                self.assertEqual(self.app("signOut", Origin=origin), 403)
        self.assertEqual(self.picks(), plan("t1"))
        self.assertTrue((self.home / "google.json").exists())
        self.assertEqual(self.save(plan("t1", "t2"), Host=f"localhost:{self.port}", Origin=f"http://localhost:{self.port}"), 204)

    def test_other_hosts_get_nothing(self):
        # A foreign name that points to this computer.
        for host in ("example.org", f"example.org:{self.port}", "127.0.0.1", f"127.0.0.1:{self.port}.example.org"):
            for path in ("/", "/picks.json", "/app", "/latest.json", "/picks-history/"):
                with self.subTest(host=host, path=path):
                    self.assertEqual(self.ask("GET", path, Host=host)[0], 403)
            self.assertEqual(self.save(plan("t2"), Host=host), 403)
            self.assertEqual(self.app("cloud", "get", "", "", Host=host), 403)
        self.assertEqual(self.picks(), plan("t1"))

    def test_other_hosts_may_not_even_ask_for_the_size(self):
        self.assertEqual(self.ask("HEAD", "/picks.json", Host="example.org")[0], 403)

    def test_only_the_picks_can_be_written(self):
        for path in ("/", "/index.html", "/picks.json/", "/picks.json?x", "/./picks.json", "/other.json", "/../outside.json", "/%2e%2e/outside.json", "/../home/google.json", "/picks-history/x.json", "/app"):
            with self.subTest(path=path):
                self.assertEqual(self.ask("PUT", path, json.dumps(plan("t2")))[0], 403)
        self.assertEqual(self.ask("POST", "/picks.json", json.dumps(plan("t2")))[0], 403)
        self.assertIn(self.ask("DELETE", "/picks.json")[0], (403, 501))
        self.assertEqual(self.picks(), plan("t1"))
        self.assertEqual((self.root / "index.html").read_text(), "the page")
        self.assertEqual((self.tmp / "outside.json").read_text(), "outside")

    def test_nothing_outside_of_the_folder_is_served(self):
        for up in ("..", "%2e%2e", "%2E%2e", ".%2e", "..%2f..", "..%5c..", "x/../..", "/..", "%252e%252e"):
            for file in ("outside.json", "home/google.json", "home/config.json"):
                with self.subTest(up=up, file=file):
                    status, text = self.ask("GET", f"/{up}/{file}")
                    self.assertEqual(status, 404)
                    self.assertNotIn("outside\n", text)
        for path in (str(self.home / "google.json"), "/" + str(self.home / "google.json"), "/google.json", "/config.json", "/picks-synced.json"):
            with self.subTest(path=path):
                self.assertEqual(self.ask("GET", path)[0], 404)


class Sync(ServeCase):
    """That the page reaches drive.py. How drive.py behaves is in test_drive.py."""

    def test_through_the_address_of_the_app(self):
        self.save(plan("t1"))
        self.assertEqual(json.loads(self.ask("GET", "/app")[1])["account"], {"ready": True, "signedIn": True, "error": None})
        self.assertEqual(self.app("cloud", "get", "", ""), {"state": None, "tag": None, "base": None, "stale": False})
        self.assertEqual(self.app("cloud", "put", json.dumps(plan("t1")), ""), {"saved": True})
        self.assertEqual(self.google.head(), plan("t1"))
        found = self.app("cloud", "get", "", "")
        self.assertEqual((found["state"], found["base"]), (plan("t1"), plan("t1")))
        self.assertEqual(self.app("cloud", "base", json.dumps(plan("t2")), ""), {})
        self.assertEqual(self.app("cloud", "get", "", "")["base"], plan("t2"))
        for secret in ("token-0", "test-secret", "refresh"):
            self.assertNotIn(secret, self.ask("GET", "/app")[1] + json.dumps(found))

    def test_signing_out_keeps_the_picks(self):
        self.save(plan("t1"))
        self.app("cloud", "put", json.dumps(plan("t1")), "")
        self.assertEqual(self.app("signOut"), {})
        self.assertFalse((self.home / "google.json").exists())
        self.assertFalse((self.home / "picks-synced.json").exists())
        self.assertEqual((self.picks(), self.google.head()), (plan("t1"), plan("t1")))

    def test_nonsense_loses_nothing(self):
        self.save(plan("t1"))
        self.app("cloud", "put", json.dumps(plan("t1")), "")
        tag = self.app("cloud", "get", "", "")["tag"]
        for body in ("{", ""):
            self.app("cloud", "put", body, tag)
        self.ask("POST", "/app", "[]")
        self.ask("POST", "/app", "{")
        self.google.store("[1]")
        self.app("cloud", "get", "", "")
        self.assertEqual(self.google.texts(), ["[1]"])
        self.assertEqual(self.picks(), plan("t1"))
        self.assertEqual(self.ask("GET", "/")[0], 200)


if __name__ == "__main__":
    unittest.main()
