"""The requests of smoke-desktop.sh to the app, and the small update feed it runs against."""
import http.server
import json
import os
import subprocess
import sys
import time
import urllib.request

NEWEST = '999.0.0'


def request(url, body=None):
    origin = '/'.join(url.split('/')[:3])
    data = None if body is None else json.dumps(body).encode()
    ask = urllib.request.Request(url, data, {'Origin': origin}, method='GET' if body is None else 'PUT')
    with urllib.request.urlopen(ask, timeout=10) as answer:
        return answer.read().decode()


def talks(url):
    days = json.loads(request(url + '/schedule.json'))['schedule']['conference']['days']
    return [t for day in days for room in day['rooms'].values() for t in room]


def plan(url):
    """Made up: every third talk, in turn to go to and to watch later."""
    return {t['guid']: 'later' if i % 2 else 'go' for i, t in enumerate(talks(url)[::3])}


def wait(what, pid, test, seconds=60):
    end, last = time.time() + seconds, None
    while time.time() < end:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            sys.exit(f'The app ended while waiting: {what}')
        try:
            if test():
                return
        except (OSError, ValueError) as e:
            last = e
        time.sleep(0.5)
    sys.exit(f'Not within {seconds} seconds: {what}' + (f' ({last})' if last else ''))


def feed(port_file):
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            entry = {'name': 'test.dmg', 'size': 1, 'sha256': '0' * 64}
            body = json.dumps({'version': NEWEST, 'notes': '', **dict.fromkeys(('dmg', 'deb-amd64', 'deb-arm64', 'appimage-amd64', 'appimage-arm64'), entry)}).encode()
            self.send_response(200 if self.path == '/latest/download/latest.json' else 404)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    with open(port_file, 'w') as file:
        file.write(str(server.server_port))
    server.serve_forever()


def answers(url, version, pid):
    wait('the app answers', int(pid), lambda: request(url + '/app'))
    app = json.loads(request(url + '/app'))
    if app['update']['version'] != version:
        sys.exit(f"The app says it is version {app['update']['version']}, but the bundle says {version}.")
    if '<title>' not in request(url + '/') or not talks(url):
        sys.exit('The page or its schedule is missing.')
    for name in ('player.js', 'notes.json', 'workshops.json', 'fonts/fonts.css'):
        request(f'{url}/{name}')


def page(url, pid):
    """The page asks for updates at the end of its start, after it has drawn the schedule. Nothing else does."""
    wait('the page asks for updates', int(pid), lambda: json.loads(request(url + '/app'))['update'].get('latest') == NEWEST)


def visible(picture, pid):
    """An empty window has some twenty colours, the page has many hundreds."""
    def colours():
        data = subprocess.run(['grim', '-t', 'ppm', '-'], check=True, capture_output=True).stdout
        return len({data[i:i + 3] for i in range(len(data) % 3, len(data), 3)})
    try:
        wait('the window shows the page', int(pid), lambda: colours() > 300, 30)
    finally:
        subprocess.run(['grim', picture], check=False)


def write(url):
    request(url + '/picks.json', {'picks': plan(url), 'skipped': {}, 'breaks': {}, 'done': {}, 'accepted': {}, 'at': int(time.time() * 1000)})


def kept(url):
    if json.loads(request(url + '/picks.json'))['picks'] != plan(url):
        sys.exit('The saved plan is not the one this test wrote.')


def saved(url, pid):
    titles = {t['guid']: t['title'] for t in talks(url)}
    going = sorted(titles[g] for g, kind in plan(url).items() if kind == 'go')
    wait('the page saves the plan', int(pid),
         lambda: sorted(x['title'] for x in json.loads(request(url + '/picks.json')).get('plan', [])) == going)


globals()[sys.argv[1]](*sys.argv[2:])
