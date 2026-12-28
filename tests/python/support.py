"""Shared by the tests. Run them with: python3 -m unittest discover -s tests/python"""
import json, os, pathlib, shutil, sys, tempfile, unittest, warnings

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.dont_write_bytecode = True
sys.path.insert(0, str(REPO))
os.environ["no_proxy"] = "*"  # the Mac's proxy settings must not get between the tests and the fake Drive

import drive  # noqa: E402

# A test that forgets to name an address reaches nothing, and never Google.
drive.CONFIG.update({k: "http://127.0.0.1:9" for k in ("signInUrl", "tokenUrl", "api")})


def plan(*talks, at=1, **more):
    """A made-up plan with these talks on "go"."""
    return {"picks": {t: "go" for t in talks}, "skipped": {}, "breaks": {}, "done": {}, "accepted": {}, "at": at} | more


def write(path, content):
    pathlib.Path(path).write_text(content if isinstance(content, str) else json.dumps(content))


class TempCase(unittest.TestCase):
    def setUp(self):
        # drive.py leaves closing the answers that carry an error to Python.
        warnings.filterwarnings("ignore", message="Implicitly cleaning up <HTTPError", category=ResourceWarning)
        self.tmp = pathlib.Path(tempfile.mkdtemp(prefix="talk-picker-test-"))
        self.addCleanup(shutil.rmtree, self.tmp)
