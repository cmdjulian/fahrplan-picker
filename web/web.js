// The picker as a plain website, without a server: Google sign-in and Drive sync right from the page.
// Only the published website has this file next to index.html. The apps and serve.py bring their own sync.

// The public id of the Google web client. It is no secret, Google accepts it only from the website's own address.
const CLIENT = '338384309285-vmho2kice14fo4pjnl6u2tc80hgbk5t4.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const LOST = 'lost'; // in place of a revision: these picks are an overwritten version, not the newest one
const API = 'https://www.googleapis.com', NAME = 'picks.json', TYPE = 'application/json; charset=UTF-8';

export async function read(url) {
  const r = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(60e3) });
  if (!r.ok) throw Error('The schedule server did not answer.');
  return r.json();
}

const PAGE = 'https://github.com/cmdjulian/fahrplan-picker/releases/latest';
// Opens a shared talk in the app. On Android the page of the link has already tried that, see scripts/build-share.js, and says
// with ?app=no that there is no app which knows it. An iPhone has none, so it stays here.
export function appLink(id) {
  if (!/^[\w-]+$/.test(id)) return null;
  if (/Android/.test(navigator.userAgent)) return new URLSearchParams(location.search).get('app') === 'no' ? PAGE
    : `intent://${location.host}${location.pathname}t/${id}/#Intent;scheme=https;package=dev.cmdjulian.fahrplan;S.browser_fallback_url=${encodeURIComponent(PAGE)};end`;
  // An iPad calls itself Macintosh too, but only there "standalone" exists. Macs can have a touchscreen by now.
  return /Macintosh/.test(navigator.userAgent) && !('standalone' in navigator) ? `talkpicker://talk/${id}` : null;
}
// Chrome on Android tells a website whether its app is installed, if both name each other: app.webmanifest and strings.xml.
export async function findApp(show) {
  const own = document.createElement('link');
  own.rel = 'manifest'; own.href = 'app.webmanifest'; document.head.append(own);
  if (!navigator.getInstalledRelatedApps || sessionStorage.getItem('stay')) return;
  const [found] = await navigator.getInstalledRelatedApps().catch(() => []);
  if (found) show(`intent://${location.host}${location.pathname}#Intent;scheme=https;package=${found.id};end`);
}
// Keeps a copy, so the page also starts without a connection.
export const offline = () => { navigator.serviceWorker?.register('sw.js').catch(() => {}) };

export function google(store, client = CLIENT) {
  let found = null, error = null, library = null, timer = 0;
  const token = () => { const t = store.get('google', null); return t?.token && t.until > Date.now() + 60e3 ? t.token : null };
  const changed = () => { clearTimeout(timer); const t = store.get('google', null); if (token()) timer = setTimeout(changed, t.until - 60e3 - Date.now()); dispatchEvent(new Event('phone-account')) };
  // Google gives a website access for about an hour. Then it has to be asked again, and only a click may open its window.
  const ended = () => !!store.get('google', null) && !token();

  const load = () => library ??= new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = ok;
    s.onerror = () => { library = null; s.remove(); no(Error('Google could not be reached.')) };
    document.head.append(s);
  });
  // Loaded before the button is pressed, because browsers block a window that opens too long after the click.
  const prepare = () => { if (client && (location.hash === '#settings' || store.get('google', null))) load().catch(() => {}) };

  async function signIn() {
    // Google does not always tell when its window is gone. After a while the button works again.
    error = null;
    const retry = setTimeout(() => done('Waiting for Google. If its window is gone, click again.'), 10e3);
    const done = e => { clearTimeout(retry); error = e; changed() };
    try { await load() } catch (e) { return done(e.message) }
    self.google.accounts.oauth2.initTokenClient({
      client_id: client, scope: SCOPE, prompt: store.get('google', null) ? '' : 'select_account',
      callback: a => {
        if (!a.access_token) return done('The sign-in was cancelled.');
        if (!(a.scope || '').split(' ').includes(SCOPE)) return done('Google Drive was not allowed. Please sign in again and tick the box.');
        done(store.set('google', { token: a.access_token, until: Date.now() + a.expires_in * 1000 }) ? null : 'This browser does not allow the page to save anything.');
      },
      error_callback: e => done(e.type === 'popup_failed_to_open' ? 'The browser blocked the Google window. Please allow it and try again.' : 'The sign-in was cancelled.'),
    }).requestAccessToken();
  }
  // Google's own access list stays as it is: taking it back there would sign out the phone and the Mac too.
  function signOut() { ['google', 'driveBase', 'driveFile'].forEach(store.del); error = null; changed() }

  async function call(method, path, body, type = TYPE) {
    const t = token();
    if (!t) { changed(); throw Error('Google has to be asked again.') }
    let r;
    try { r = await fetch(API + path, { method, body, cache: 'no-store', signal: AbortSignal.timeout(30e3), headers: { Authorization: 'Bearer ' + t, ...(body === undefined ? {} : { 'Content-Type': type }) } }) }
    catch { throw Error('Google Drive could not be reached.') }
    if (r.status === 401) { const now = store.get('google', null); if (now?.token === t) store.set('google', { token: '', until: 0 }); changed(); throw Error('Google has to be asked again.') }
    return r;
  }
  async function good(r) {
    if (r.ok) return r.status === 204 ? null : r.json();
    throw Error(r.status === 403 ? 'Google Drive refused access. Please sign in again.' : `Google Drive answered with error ${r.status}.`);
  }
  // The same steps as in drive.py and Drive.kt. The oldest file counts, in case two devices created one at the same time.
  async function find() {
    const { files } = await good(await call('GET', '/drive/v3/files?spaces=appDataFolder&orderBy=createdTime&fields=files(id,name,headRevisionId)'));
    return files.find(f => f.name === NAME) || null;
  }
  async function get() {
    const f = await find();
    if (!f) return { state: null, tag: null, base: null, stale: false };
    found = f.id;
    let seen = store.get('driveFile', {});
    const known = seen.file === f.id;
    if (known && seen.check) seen = await check(f.id, seen);
    const wanted = known && seen.lost || f.headRevisionId;
    const r = await call('GET', `/drive/v3/files/${f.id}/revisions/${wanted}?alt=media`);
    if (r.status === 404 && wanted !== f.headRevisionId) { store.set('driveFile', { file: f.id }); return get() }
    const state = await good(r).catch(e => { throw e instanceof SyntaxError ? Error('The copy in Google Drive is damaged.') : e });
    if (!state?.picks || typeof state.picks !== 'object' || Array.isArray(state.picks)) throw Error('The copy in Google Drive is damaged.');
    return { state, tag: `${f.id}:${wanted === f.headRevisionId ? wanted : LOST}`, base: known ? store.get('driveBase', null) : null, stale: wanted !== f.headRevisionId };
  }
  const synced = (file, state) => { store.set('driveBase', state); store.set('driveFile', { file }); return true };
  // False if the stored picks are no longer the ones with this tag.
  async function put(text, tag) {
    if (!tag) return create(text);
    const [file, revision] = tag.split(':');
    // The overwritten change is part of the picks here now. The newest version still has to be looked at.
    if (revision === LOST) { store.set('driveFile', { file }); return false }
    const now = await find();
    if (now?.id !== file || now.headRevisionId !== revision) return false;
    // Noted before the upload, so it is not forgotten if the connection breaks.
    store.set('driveFile', { file, check: revision });
    const r = await call('PATCH', `/upload/drive/v3/files/${file}?uploadType=media&fields=headRevisionId`, text);
    if (r.status === 404) return false;
    const mine = (await good(r)).headRevisionId;
    // Drive cannot refuse to overwrite a newer version, but it lists all of them. If another device was faster,
    // its version is right before this one. It is then read again and combined.
    const seen = { file, check: revision, mine };
    store.set('driveFile', seen);
    return (await check(file, seen)).lost ? false : synced(file, JSON.parse(text));
  }
  // Finds out whether the last upload has overwritten a version nobody here has seen.
  async function check(file, { check: before, mine }) {
    const ids = (await good(await call('GET', `/drive/v3/files/${file}/revisions?pageSize=1000&fields=revisions(id)`))).revisions.map(x => x.id), i = ids.indexOf(mine), b = ids.indexOf(before);
    // If it is not known whether the upload arrived and there are several new versions, the first may be the overwritten one.
    const last = i > 0 ? ids[i - 1] : i < 0 && b >= 0 && ids.length - b > 2 ? ids[b + 1] : before;
    const seen = last === before ? { file } : { file, lost: last };
    store.set('driveFile', seen);
    return seen;
  }
  async function create(text) {
    if (await find()) return false;
    const edge = 'picks-' + crypto.randomUUID(), part = `\r\nContent-Type: ${TYPE}\r\n\r\n`;
    const body = `--${edge}${part}${JSON.stringify({ name: NAME, parents: ['appDataFolder'] })}\r\n--${edge}${part}${text}\r\n--${edge}--`;
    const { id } = await good(await call('POST', '/upload/drive/v3/files?uploadType=multipart&fields=id', body, `multipart/related; boundary=${edge}`));
    if ((await find())?.id !== id) { await call('DELETE', `/drive/v3/files/${id}`); return false }
    return synced(id, JSON.parse(text));
  }
  async function cloud(op, body, tag) {
    try {
      if (op === 'get') return await get();
      if (op === 'put') return { saved: await put(body, tag) };
      // From now on the synced copy belongs to this file, also if this browser never uploads anything.
      store.set('driveBase', JSON.parse(body)); if (found) store.set('driveFile', { file: found }); return {};
    } catch (e) { return { error: e.message } }
  }

  addEventListener('hashchange', prepare); prepare();
  // Signing in or out in one tab counts for the others too.
  addEventListener('storage', e => { if (e.key === 'fp-google') changed() });
  if (token()) changed();
  return {
    account: () => JSON.stringify({ ready: !!client, signedIn: !!token(), again: ended(), error: error || (ended() ? 'Google allows a website to sync for one hour at a time. Your picks stay in this browser, sign in again to sync them.' : null) }),
    signIn, signOut, cloud, checkUpdate() {},
  };
}
