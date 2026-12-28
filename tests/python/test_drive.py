"""drive.py against a fake Google Drive."""
import json, os, stat, threading, unittest, urllib.parse, urllib.request
from unittest import mock
from support import TempCase, drive, plan, write
from fake_drive import SCOPE, FakeDrive


class DriveCase(TempCase):
    def setUp(self):
        super().setUp()
        self.google = FakeDrive()
        self.enterContext(self.google)

    def device(self, name="a", **login):
        """A computer that has signed in."""
        home = self.tmp / name
        home.mkdir()
        write(home / "config.json", self.google.config())
        write(home / "google.json", self.google.login(**login))
        return drive.Drive(str(home))

    def get(self, device):
        answer = device.answer("get")
        self.assertNotIn("error", answer)
        return answer

    def put(self, device, state, tag=None):
        """tag is None for the version that is stored now."""
        answer = device.answer("put", json.dumps(state), self.get(device)["tag"] or "" if tag is None else tag)
        self.assertNotIn("error", answer)
        return answer["saved"]

    def talks(self):
        return sorted(self.google.head()["picks"])


class Exchange(DriveCase):
    def test_first_upload(self):
        a = self.device()
        self.assertEqual(self.get(a), {"state": None, "tag": None, "base": None, "stale": False})
        mine = plan("t1", "t2", breaks={"2026-12-27": [{"start": 1, "end": 2, "label": "Käffchen ☕ --picks-boundary"}]})
        self.assertTrue(self.put(a, mine))
        self.assertEqual(self.google.head(), mine)
        self.assertEqual([f["name"] for f in self.google.files.values()], ["picks.json"])
        found = self.get(a)
        self.assertEqual((found["state"], found["base"], found["stale"]), (mine, mine, False))

    def test_changes_go_back_and_forth(self):
        a, b = self.device("a"), self.device("b")
        self.put(a, plan("t1"))
        found = self.get(b)
        self.assertEqual(found["state"], plan("t1"))
        self.assertIsNone(found["base"], "b has never synced, so it must not take missing talks for removed ones")
        self.assertTrue(self.put(b, plan("t1", "t2")))
        found = self.get(a)
        self.assertEqual((found["state"], found["base"]), (plan("t1", "t2"), plan("t1")))
        self.assertTrue(self.put(a, plan("t1", "t2", "t3")))
        self.assertEqual(self.get(b)["state"], plan("t1", "t2", "t3"))
        self.assertEqual(len(self.google.files), 1)

    def test_base_can_be_set_without_an_upload(self):
        a, b = self.device("a"), self.device("b")
        self.put(a, plan("t1"))
        self.put(b, plan("t1", "t2"))
        self.assertEqual(a.answer("base", json.dumps(plan("t1", "t2"))), {})
        self.assertEqual(self.get(a)["base"], plan("t1", "t2"))

    def test_base_of_a_device_that_has_only_downloaded(self):
        # Otherwise the page cannot tell removed picks from new ones, and they come back.
        a, b = self.device("a"), self.device("b")
        self.put(a, plan("t1"))
        b.answer("base", json.dumps(self.get(b)["state"]))
        self.assertEqual(self.get(b)["base"], plan("t1"))

    def test_older_data_does_not_replace_newer_data(self):
        a, b = self.device("a"), self.device("b")
        self.put(a, plan("t1"))
        old = self.get(a)["tag"]
        self.put(b, plan("t1", "t2"))
        self.assertFalse(self.put(a, plan("t1", "t3"), old))
        self.assertFalse(self.put(a, plan("t3"), ""), "a first upload is no way around it")
        self.assertEqual(self.talks(), ["t1", "t2"])
        self.assertEqual(self.get(a)["base"], plan("t1"), "a refused upload was not synced")

    def test_other_files_are_left_alone(self):
        self.google.store("something else", name="other.json")
        a = self.device()
        self.assertIsNone(self.get(a)["state"])
        self.assertTrue(self.put(a, plan("t1")))
        self.assertTrue(self.put(a, plan("t2")))
        self.assertEqual(sorted(f["name"] for f in self.google.files.values()), ["other.json", "picks.json"])
        self.assertEqual(self.google.texts()[0], "something else")


class AtTheSameTime(DriveCase):
    def setUp(self):
        super().setUp()
        self.a, self.b = self.device("a"), self.device("b")

    def race(self, **more):
        """b stores t3 just before the upload of t2 by a arrives, which a cannot prevent."""
        self.put(self.a, plan("t1"))
        self.get(self.b)
        self.b.answer("base", json.dumps(plan("t1")))
        self.google.plan("PATCH", "uploadType=media", before=lambda: self.assertTrue(self.put(self.b, plan("t1", "t3"))), **more)
        return self.a.answer("put", json.dumps(plan("t1", "t2")), self.get(self.a)["tag"])

    def combine(self, device, mine):
        """What the page does next, for picks that were only added."""
        first, both = None, mine
        for _ in range(5):
            found = self.get(device)
            first = first or found
            both = plan(*{**found["state"]["picks"], **both["picks"]})
            if self.put(device, both, found["tag"]):
                return first, True
        return first, False

    def test_overwritten_change_is_brought_back(self):
        self.assertEqual(self.race(), {"saved": False})
        found, saved = self.combine(self.a, plan("t1", "t2"))
        self.assertEqual((found["state"], found["base"], found["stale"]), (plan("t1", "t3"), plan("t1"), True))
        self.assertTrue(saved)
        self.assertEqual(self.talks(), ["t1", "t2", "t3"])
        self.assertFalse(self.get(self.a)["stale"])

    def test_overwritten_change_is_brought_back_after_a_restart(self):
        self.race()
        self.a = drive.Drive(self.a.home)
        self.assertTrue(self.combine(self.a, plan("t1", "t2"))[1])
        self.assertEqual(self.talks(), ["t1", "t2", "t3"])

    def test_overwritten_version_that_google_has_removed(self):
        self.race()
        lost = self.a.read("drive.json")["lost"]
        self.google.plan("GET", f"revisions/{lost}", answer=(404, {}))
        found = self.get(self.a)
        self.assertEqual((found["state"], found["stale"]), (plan("t1", "t2"), False))

    def test_first_uploads(self):
        self.google.plan("POST", "uploadType=multipart", before=lambda: self.assertTrue(self.put(self.b, plan("t2"))))
        self.assertFalse(self.put(self.a, plan("t1")))
        self.assertEqual(len(self.google.files), 1)
        found, saved = self.combine(self.a, plan("t1"))
        self.assertIsNone(found["base"])
        self.assertTrue(saved)
        self.assertEqual(self.talks(), ["t1", "t2"])

    def test_file_deleted_during_an_upload(self):
        self.put(self.a, plan("t1"))
        self.google.plan("PATCH", "uploadType=media", before=self.google.files.clear)
        self.assertFalse(self.put(self.a, plan("t1", "t2")))
        found = self.get(self.a)
        self.assertEqual((found["state"], found["base"]), (None, None))
        self.assertTrue(self.put(self.a, plan("t1", "t2")))
        self.assertEqual(self.talks(), ["t1", "t2"])

    # A second mishap within the seconds around an upload.

    def test_a_third_change_before_the_overwritten_one_is_back(self):
        self.race()
        self.assertTrue(self.put(self.b, plan("t1", "t2", "t4")))
        self.combine(self.a, plan("t1", "t2"))
        self.assertIn("t4", self.talks())

    def test_the_list_of_versions_does_not_load(self):
        # put() must not report success, because it cannot know whether it has overwritten something.
        # The first list is the one b asks for.
        self.google.plan("GET", "/revisions?")
        self.google.plan("GET", "/revisions?", answer=(503, {}))
        self.assertNotEqual(self.race(), {"saved": True})

    def test_the_connection_breaks_after_an_overwriting_upload(self):
        self.assertEqual(self.race(drop=True), {"error": "No connection."})
        self.combine(self.a, plan("t1", "t2"))
        self.assertIn("t3", self.talks())


class Login(DriveCase):
    def test_expired_token_is_renewed(self):
        a = self.device(until=0)
        self.assertTrue(self.put(a, plan("t1")))
        self.assertEqual(self.google.renewals, 1)
        self.assertEqual(self.google.forms, [{"grant_type": "refresh_token", "refresh_token": "refresh", "client_id": "test-client", "client_secret": "test-secret"}])
        self.assertEqual(a.read("google.json")["refresh_token"], "refresh")

    def test_rejected_token_is_renewed_in_the_middle_of_an_upload(self):
        a = self.device()
        self.put(a, plan("t1"))
        self.google.plan("PATCH", "uploadType=media", before=lambda: setattr(self.google, "token", "another"))
        self.assertTrue(self.put(a, plan("t1", "t2")))
        self.assertEqual((self.google.renewals, self.talks()), (1, ["t1", "t2"]))

    def test_several_requests_renew_only_once(self):
        a = self.device(until=0)
        threads = [threading.Thread(target=a.answer, args=("get",)) for _ in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(self.google.renewals, 1)

    def test_token_that_stays_rejected(self):
        a = self.device()
        self.put(a, plan("t1"))
        self.google.plan("GET", "/drive/v3/files", answer=(401, {}), times=9)
        self.assertEqual(a.answer("get"), {"error": "Google Drive answered with error 401."})
        self.assertEqual(self.google.renewals, 1)

    def test_lost_grant_asks_to_sign_in_again(self):
        a = self.device()
        self.put(a, plan("t1"))
        self.google.token, self.google.grant = "another", False
        self.assertEqual(a.answer("get"), {"error": "Your Google sign-in has ended. Please sign in again."})
        self.assertEqual(a.account(), {"ready": True, "signedIn": False, "error": "Your Google sign-in has ended. Please sign in again."})
        self.assertFalse(os.path.exists(os.path.join(a.home, "picks-synced.json")))
        self.assertEqual(a.answer("get"), {"error": "Please sign in with Google."})
        self.assertEqual(self.talks(), ["t1"])

    def test_google_being_down_does_not_sign_out(self):
        a = self.device(until=0)
        self.google.down = True
        self.assertEqual(a.answer("get"), {"error": "Google did not renew the sign-in."})
        self.assertTrue(a.signed_in)
        self.google.down = False
        self.assertIsNone(self.get(a)["state"])

    def test_files_are_private(self):
        a = self.device("a", until=0)
        a.home = str(self.tmp / "new" / "home")
        before = os.umask(0)
        try:
            a.keep(self.google.login())
            self.put(a, plan("t1"))
        finally:
            os.umask(before)
        self.assertEqual(stat.S_IMODE(os.stat(a.home).st_mode), 0o700)
        self.assertEqual({n: oct(stat.S_IMODE(os.stat(os.path.join(a.home, n)).st_mode)) for n in os.listdir(a.home)}, dict.fromkeys(("google.json", "drive.json", "picks-synced.json"), "0o600"))

    def sign_in(self, device, change=lambda q: q, **answer):
        """Plays the browser and Google's page: goes back to the app with what Google would send."""
        def browser(address):
            asked = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(address).query))
            self.asked = asked
            back = change({"state": asked["state"], "code": "the-code"})
            with urllib.request.urlopen(f"{asked['redirect_uri']}/?{urllib.parse.urlencode(back)}") as page:
                self.page = page.read().decode()
        with mock.patch.object(drive.webbrowser, "open", browser):
            device.sign_in()
        if device.waiting:
            device.waiting.shutdown()

    def test_signing_in_forgets_the_last_sync(self):
        a, b = self.device("a"), self.device("b")
        self.put(a, plan("t1", "t2"))
        self.put(b, plan("t1"))
        self.sign_in(a)
        self.assertIn("You are signed in", self.page)
        self.assertEqual((self.asked["scope"], self.asked["code_challenge_method"]), (SCOPE, "S256"))
        self.assertEqual(self.google.forms[-1]["code"], "the-code")
        self.assertIsNone(self.get(a)["base"], "otherwise t2 would look like removed on the other device")

    def test_sign_in_that_fails_keeps_the_login(self):
        a = self.device()
        login = a.read("google.json")
        self.sign_in(a, lambda q: q | {"state": "forged"})
        self.assertIn("no longer valid", self.page)
        self.assertIsNone(a.error)
        self.sign_in(a, lambda q: {"state": q["state"], "error": "access_denied"})
        self.assertEqual(a.error, "The sign-in was cancelled.")
        self.google.plan("POST", "/token", answer=(200, {"access_token": "x", "refresh_token": "y", "expires_in": 9, "scope": "openid"}))
        self.sign_in(a)
        self.assertIn("tick the box", a.error)
        self.google.down = True
        self.sign_in(a)
        self.assertEqual(a.error, "Google did not complete the sign-in.")
        self.assertEqual(a.read("google.json"), login)


class Trouble(DriveCase):
    def setUp(self):
        super().setUp()
        self.a = self.device()
        self.put(self.a, plan("t1"))
        self.tag = self.get(self.a)["tag"]

    def tearDown(self):
        """Whatever went wrong, the stored picks and what is known about them stay as they were."""
        self.assertEqual(self.a.read("picks-synced.json"), plan("t1"))
        self.assertTrue(self.a.signed_in)

    def test_errors_of_google_drive(self):
        for status, message in ((403, "Google Drive refused access. Please sign in again."), (404, "Google Drive answered with error 404."), (429, "Google Drive answered with error 429."), (500, "Google Drive answered with error 500."), (503, "Google Drive answered with error 503.")):
            for part in ("/files?", "alt=media"):
                with self.subTest(status=status, part=part):
                    self.google.plan("GET", part, answer=(status, "<html>"))
                    self.assertEqual(self.a.answer("get"), {"error": message})
            if status != 404:
                with self.subTest(status=status, part="upload"):
                    self.google.plan("PATCH", "uploadType=media", answer=(status, {}))
                    self.assertEqual(self.a.answer("put", json.dumps(plan("t2")), self.tag), {"error": message})
        self.assertEqual(self.talks(), ["t1"])

    def test_no_connection(self):
        self.a.config["api"] = "http://127.0.0.1:9"
        self.assertEqual(self.a.answer("get"), {"error": "No connection."})
        self.assertEqual(self.a.answer("put", json.dumps(plan("t2")), self.tag), {"error": "No connection."})
        self.a.config["api"] = self.google.url
        self.assertEqual(self.get(self.a)["state"], plan("t1"))

    def test_connection_that_breaks_after_an_upload(self):
        self.google.plan("PATCH", "uploadType=media", drop=True)
        self.assertEqual(self.a.answer("put", json.dumps(plan("t1", "t2")), self.tag), {"error": "No connection."})
        found = self.get(self.a)
        self.assertEqual((found["state"], found["base"]), (plan("t1", "t2"), plan("t1")))

    def test_damaged_copy_in_google_drive(self):
        for text in ("", "{", '{"picks": {"t1": "g', "{}", '{"picks": []}', '{"picks": null}', "\x00\x01"):
            with self.subTest(text=text):
                self.google.store(text)
                self.assertEqual(self.a.answer("get"), {"error": "The copy in Google Drive is damaged."})
                self.assertFalse(self.a.answer("put", json.dumps(plan("t2")), "")["saved"])
                self.assertEqual(self.google.texts(), [text])

    def test_damaged_copy_that_is_a_list(self):
        self.google.store("[1]")
        self.assertEqual(self.a.answer("get"), {"error": "The copy in Google Drive is damaged."})

    def test_unknown_request(self):
        self.assertEqual(self.a.answer("delete"), {"error": "Unknown request."})


class DamagedFilesHere(DriveCase):
    def damage(self, name):
        a = self.device()
        self.put(a, plan("t1"))
        path = os.path.join(a.home, name)
        with open(path) as f:
            text = f.read()
        write(path, text[:len(text) // 2])
        return drive.Drive(a.home)

    def test_last_synced_copy(self):
        # Without a base nothing counts as removed.
        found = self.get(self.damage("picks-synced.json"))
        self.assertEqual((found["state"], found["base"]), (plan("t1"), None))

    def test_name_of_the_file_in_google_drive(self):
        found = self.get(self.damage("drive.json"))
        self.assertEqual((found["state"], found["base"]), (plan("t1"), None))

    def test_login(self):
        self.assertEqual(self.damage("google.json").answer("get"), {"error": "Please sign in with Google."})
        self.assertEqual(self.talks(), ["t1"])

    def test_config(self):
        self.assertEqual(self.damage("config.json").account(), {"ready": False, "signedIn": True, "error": None})


if __name__ == "__main__":
    unittest.main()
