'use strict';
/* The Caravan Games launcher: one sign-in, a library of games, downloads for playing offline, friends. */
const { app, BrowserWindow, ipcMain, net, protocol, session, shell, Menu, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const games = require('./games');
const updates = require('./updates');
const VERSION = require('./package.json').version;

const LIVE = 'https://casino-game-x5ud.onrender.com';
// another server can only be named for testing, and only one on this computer
const SERVER = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.CARAVAN_SERVER || '') ? process.env.CARAVAN_SERVER : LIVE;
if (process.env.CARAVAN_DATA) app.setPath('userData', process.env.CARAVAN_DATA);

// The two studio games. Only these are ever signed in for the player, whatever the server's list says.
const BUILT_IN = [
  { id: 'jerusalem', kind: 'web', name: 'Road to Jerusalem', url: 'https://road-to-jerusalem.onrender.com/', offline: true,
    blurb: 'A 3D sword-fighting adventure around Jerusalem, about 1170. Errands, a long story, houses to buy, and quests with friends.',
    art: 'jerusalem.svg' },
  { id: 'casino', kind: 'web', name: 'Play Chip Casino', url: SERVER + '/', offline: false,
    blurb: 'Cards, tables, races, poker and more with pretend chips, never real money. Shared with friends, so it needs the internet.',
    art: 'casino.svg' },
];

protocol.registerSchemesAsPrivileged([{ scheme: 'game', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

const file = (...parts) => path.join(app.getPath('userData'), ...parts);
const read = (name, otherwise) => { try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return otherwise; } };
const write = (name, value) => fs.writeFileSync(file(name), JSON.stringify(value), { mode: 0o600 });

let win = null, ticket = null, online = false;
let account = null;    // { name, key }: the key is what the server gave this computer instead of the password
let library = {};      // id -> { game, at } for what is downloaded
let catalog = null;    // what the server last said, kept for when there is no internet
const windows = new Map();   // id -> open game window
const running = new Map();   // id -> how to stop a program that is running
let update = { version: '', busy: false };   // a newer launcher that can be had
const busy = new Map();      // id -> how a download is going

const gameFolder = id => file('games', id);
const allGames = () => {
  const added = (catalog?.games || []).filter(g => /^g-[0-9a-f]{12}$/.test(g.id));
  const listed = [...BUILT_IN, ...added];
  // a downloaded game stays in the library even if the list cannot be reached or no longer has it
  for (const [id, kept] of Object.entries(library)) if (!listed.some(g => g.id === id)) listed.push(kept.game);
  return listed;
};
const find = id => allGames().find(g => g.id === id);
const playing = () => [...running.keys(), ...windows.keys()].at(-1) || '';

function state(note) {
  return {
    account: account && { name: account.name }, version: VERSION, update, online, owner: !!catalog?.owner, system: games.SYSTEM, note,
    people: online ? catalog?.people || [] : [],
    games: account ? allGames().map(g => ({
      ...g, builtIn: BUILT_IN.some(b => b.id === g.id), installed: !!library[g.id], busy: busy.get(g.id) || '',
      open: windows.has(g.id) || running.has(g.id),
    })) : [],
  };
}
const tell = note => win && !win.isDestroyed() && win.webContents.send('state', state(note));

async function post(route, body) {
  const reply = await net.fetch(SERVER + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
  return { status: reply.status, data: await reply.json().catch(() => ({})) };
}

async function signIn(name, password, newPassword) {
  const same = account && account.name.toLowerCase() === String(name).trim().toLowerCase();
  const { status, data } = await post('/api/studio/signin', { name, password, newPassword, key: same && !password ? account.key : '' });
  if (status !== 200) return { error: data.error || 'The server could not sign you in.', upgrade: !!data.upgrade, status };
  ticket = data.session;
  account = { name: data.name, key: data.key || account.key };
  write('account.json', account);
  online = true;
  return {};
}

/** One call to the server's launcher address, signing in again if it has restarted. */
async function ask(body = {}) {
  if (!account) return { error: 'Sign in first.' };
  try {
    if (!ticket) {
      const again = await signIn(account.name, '');
      if (again.error) {
        if (again.status === 409) signOut();   // the password was reset, so this computer is signed out
        return again;
      }
    }
    let reply = await post('/api/studio/launcher', { session: ticket, playing: playing(), ...body });
    if (reply.status === 401) { ticket = null; return ask(body); }
    if (reply.status === 404) return { error: 'The server does not have the launcher part yet.' };
    online = true;
    if (reply.status !== 200) return { error: reply.data.error || 'That did not work.' };
    catalog = reply.data;
    write('catalog.json', catalog);
    return {};
  } catch {
    online = false;
    return { error: 'No connection to the server. Downloaded games still work.' };
  }
}

const refresh = async () => { if (account) { await ask(); tell(); } };

function signOut() {
  account = ticket = catalog = null;
  for (const w of windows.values()) w.destroy();
  fs.rmSync(file('account.json'), { force: true });
  fs.rmSync(file('catalog.json'), { force: true });
  tell();
}

/* ---------- game windows ---------- */
const TYPES = { '.html': 'text/html', '.htm': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary' };

/** game://<id>/... serves the downloaded copy of that game. */
function serve(request) {
  const url = new URL(request.url);
  let name = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!name || name.endsWith('/')) name += 'index.html';
  const found = library[url.hostname] && games.inside(gameFolder(url.hostname), name);
  if (!found || !fs.existsSync(found) || !fs.statSync(found).isFile()) return new Response('Not found', { status: 404 });
  return new Response(fs.readFileSync(found), { headers: { 'Content-Type': TYPES[path.extname(found).toLowerCase()] || 'application/octet-stream' } });
}

const prepared = new Set();
/** Each player has their own saved games on a shared computer. */
function home() {
  const partition = 'persist:player-' + encodeURIComponent(account.name.toLowerCase());
  const ses = session.fromPartition(partition);
  if (!prepared.has(partition)) {
    prepared.add(partition);
    ses.protocol.handle('game', serve);
    ses.setPermissionRequestHandler((contents, permission, allow) => allow(['pointerLock', 'fullscreen'].includes(permission)));
    // testing only: the game asks the live server by name, so answer those requests from the one on this computer
    if (SERVER !== LIVE) ses.protocol.handle('https', async request => {
      if (!request.url.startsWith(LIVE + '/')) return ses.fetch(request, { bypassCustomProtocolHandlers: true });
      return net.fetch(SERVER + request.url.slice(LIVE.length), { method: request.method, headers: { 'Content-Type': 'application/json', Origin: 'game://jerusalem' },
        body: request.method === 'POST' ? await request.arrayBuffer() : undefined });
    });
  }
  return partition;
}

const addressOf = game => (library[game.id] ? `game://${game.id}/index.html` : game.url);

function gameWindow(game, hidden) {
  const address = addressOf(game);
  const w = new BrowserWindow({
    width: 1280, height: 800, show: !hidden, title: game.name, backgroundColor: '#000000', autoHideMenuBar: true,
    webPreferences: { partition: home(), preload: path.join(__dirname, 'gamepreload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: !hidden },
  });
  const outside = url => { if (/^https:/.test(url)) shell.openExternal(url); };
  w.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).host !== new URL(address).host) { event.preventDefault(); outside(url); }
  });
  w.loadURL(address).catch(() => {});
  return w;
}

/** The account to hand a page, only for the two studio games at their own addresses. */
ipcMain.on('account-for-game', (event) => {
  event.returnValue = accountFor(event.senderFrame?.url);   // set once: the first value set is the answer
});
function accountFor(address) {
  if (!account) return null;
  let url;
  try { url = new URL(address); } catch { return null; }
  if (url.protocol === 'game:' ? url.hostname === 'jerusalem' : url.origin === new URL(BUILT_IN[0].url).origin) return { game: 'jerusalem', ...account };
  if (url.origin === new URL(SERVER).origin) return { game: 'casino', ...account };
  return null;
}

/** Right after downloading Road to Jerusalem, open it unseen so this computer gets the account's saved
    progress before anyone plays offline. */
async function fetchSave(game) {
  if (game.id !== 'jerusalem' || !online) return;
  const w = gameWindow(game, true);
  for (let i = 0; i < 40 && !w.isDestroyed(); i++) {
    await new Promise(go => setTimeout(go, 1000));
    const ready = await w.webContents.executeJavaScript('!!(JSON.parse(localStorage.getItem("railmaps-account")||"{}").owner)').catch(() => false);
    if (ready) { await new Promise(go => setTimeout(go, 3000)); break; }
  }
  if (!w.isDestroyed()) w.destroy();
}

/* ---------- the files of a downloaded game ---------- */
const recordFile = id => file('manifests', id + '.json');
async function record(id) {
  const files = await games.snapshot(gameFolder(id));
  fs.mkdirSync(path.dirname(recordFile(id)), { recursive: true });
  write(path.join('manifests', id + '.json'), files);
}

function browse(id) {
  if (!library[id]) return {};
  return shell.openPath(gameFolder(id)).then(problem => (problem ? { error: 'The folder could not be opened.' } : {}));
}

/** Checks every downloaded file and, if any is damaged or missing, downloads the game again. */
async function verify(id) {
  const game = find(id);
  if (!game || !library[id] || busy.has(id) || windows.has(id) || running.has(id)) return {};
  busy.set(id, 'Verifying files');
  tell();
  const recorded = read(path.join('manifests', id + '.json'), null);
  let bad = [];
  try { if (recorded) bad = await games.damaged(gameFolder(id), recorded); }
  finally { busy.delete(id); tell(); }
  if (recorded && !bad.length) return { said: `All ${Object.keys(recorded).length} files are fine.` };
  const found = recorded ? `${bad.length} ${bad.length === 1 ? 'file is' : 'files are'} damaged or missing.`
    : 'This copy was downloaded before files could be checked.';
  if (!online) return { error: found + ' Go online and verify again to repair it.' };
  if (game.kind === 'program') {
    const answer = await dialog.showMessageBox(win, { type: 'question', buttons: ['Download again', 'Cancel'], cancelId: 1,
      message: found, detail: `Downloading ${game.name} again replaces its whole folder, including anything the game saved inside it.` });
    if (answer.response !== 0) return {};
  }
  const result = await install(id);
  return result.error ? result : { said: found + ' The game was downloaded again.' };
}

async function install(id) {
  const game = find(id);
  if (!game || busy.has(id) || windows.has(id) || running.has(id)) return {};
  if (game.id === 'casino') return { error: 'The casino is shared with friends and only plays online.' };
  const progress = text => { busy.set(id, text); tell(); };
  const folder = gameFolder(id), fresh = folder + '.new';
  try {
    progress('Starting the download');
    fs.rmSync(fresh, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    const fetch = (address, options) => net.fetch(address, options);
    if (game.kind === 'program') await games.installProgram(fetch, game, fresh, progress);
    else await games.copySite(fetch, game.url, fresh, progress);
    fs.rmSync(folder, { recursive: true, force: true });   // the old copy stays until the new one is whole
    fs.renameSync(fresh, folder);
    library[id] = { game: { ...game, waiting: false }, at: Date.now() };
    write('library.json', library);
    await record(id);
    progress('Fetching your saved game');
    await fetchSave(game);
    return {};
  } catch (e) {
    fs.rmSync(fresh, { recursive: true, force: true });
    return { error: e.message || 'The download did not finish.' };
  } finally { busy.delete(id); tell(); }
}

async function uninstall(id) {
  const game = find(id);
  if (!game || !library[id] || windows.has(id) || running.has(id)) return {};
  const answer = await dialog.showMessageBox(win, { type: 'question', buttons: ['Remove', 'Keep'], cancelId: 1,
    message: `Remove ${game.name} from this computer?`, detail: game.kind === 'program' ? 'The downloaded program is deleted.' : 'Your saved progress stays.' });
  if (answer.response !== 0) return {};
  fs.rmSync(gameFolder(id), { recursive: true, force: true });
  fs.rmSync(recordFile(id), { force: true });
  delete library[id];
  write('library.json', library);
  tell();
  return {};
}

/** A downloaded web game is copied again before it starts, so it gets the newest version. With no
    internet, or if anything goes wrong, the copy already here is played. */
async function refreshCopy(game) {
  const folder = gameFolder(game.id), fresh = folder + '.new';
  busy.set(game.id, 'Checking for a new version');
  tell();
  try {
    fs.rmSync(fresh, { recursive: true, force: true });
    const stop = AbortSignal.timeout(20000);
    await games.copySite((address, options) => net.fetch(address, { ...options, signal: stop }), game.url, fresh, () => {});
    fs.rmSync(folder, { recursive: true, force: true });
    fs.renameSync(fresh, folder);
    library[game.id] = { game: { ...game, waiting: false }, at: Date.now() };
    write('library.json', library);
    await record(game.id);
  } catch { fs.rmSync(fresh, { recursive: true, force: true }); }
  finally { busy.delete(game.id); }
}

async function play(id) {
  const game = find(id);
  if (!game || !account || busy.has(id)) return {};
  if (windows.has(id)) { windows.get(id).focus(); return {}; }
  try {
    if (game.kind === 'program') {
      if (!library[id]) return { error: 'Install the game first.' };
      if (!running.has(id)) {
        const stop = games.startProgram(library[id].game, gameFolder(id), () => { running.delete(id); refresh(); tell(); });
        running.set(id, stop);
      }
    } else {
      if (!library[id] && !online) return { error: 'This game is not downloaded, so it needs the internet.' };
      if (library[id] && online) await refreshCopy(game);
      if (!account || windows.has(id)) return {};
      const w = gameWindow(game);
      windows.set(id, w);
      w.on('closed', () => { windows.delete(id); refresh(); tell(); });
    }
  } catch (e) { return { error: e.message }; }
  refresh();
  tell();
  return {};
}

function stopGame(id) {
  const w = windows.get(id);
  if (w) {
    w.close();   // lets the page save; if it will not close, it is shut anyway
    setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, 3000);
  }
  running.get(id)?.();
  return {};
}

/* ---------- newer launchers ---------- */
async function checkUpdate() {
  try {
    const found = await updates.check((address, options) => net.fetch(address, options), VERSION);
    update = { version: found ? found.version : '', busy: false };
    tell();
    return found ? {} : { said: 'You have the newest launcher.' };
  } catch { return { error: 'Could not check for updates. Try again later.' }; }
}

async function takeUpdate() {
  if (update.busy) return {};
  if (windows.size || running.size || busy.size) return { error: 'Stop your games and let downloads finish first.' };
  update = { ...update, busy: true };
  tell();
  try {
    await updates.install((address, options) => net.fetch(address, options), VERSION, app.getPath('userData'));
    if (windows.size || running.size || busy.size) return { error: 'The update is ready. It starts the next time you open the launcher.' };
    app.relaunch();
    app.exit(0);
  } catch (e) { return { error: e.message || 'The update did not download.' }; }
  finally { update = { ...update, busy: false }; tell(); }
  return {};
}

/* ---------- the launcher window ---------- */
const actions = {
  state: () => ({}),
  signIn: async ({ name, password, newPassword }) => {
    try {
      const result = await signIn(name, password, newPassword);
      if (!result.error) await ask();
      return result;
    } catch { return { error: 'No connection to the server. It can take a minute to wake up; try again.' }; }
  },
  signOut: () => { signOut(); return {}; },
  refresh: () => ask(),
  friend: ({ name }) => ask({ do: 'friend', name }),
  unfriend: ({ name }) => ask({ do: 'unfriend', name }),
  addGame: ({ game }) => ask({ do: 'add', game }),
  allowGame: ({ id }) => ask({ do: 'allow', id }),
  removeGame: ({ id }) => ask({ do: 'remove', id }),
  install: ({ id }) => install(id),
  uninstall: ({ id }) => uninstall(id),
  play: ({ id }) => play(id),
  stop: ({ id }) => stopGame(id),
  browse: ({ id }) => browse(id),
  verify: ({ id }) => verify(id),
  checkUpdate: () => checkUpdate(),
  takeUpdate: () => takeUpdate(),
};

const page = pathToFileURL(path.join(__dirname, 'ui', 'index.html')).href;
ipcMain.handle('do', async (event, what, details) => {
  if (event.senderFrame.url !== page || !Object.hasOwn(actions, what)) return null;
  const result = await actions[what](details || {});
  return { ...state(), ...result };
});

function openLauncher() {
  win = new BrowserWindow({
    width: 1180, height: 760, minWidth: 900, minHeight: 600, title: 'Caravan Games', backgroundColor: '#17100b', autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.loadURL(page);
  win.webContents.once('did-finish-load', () => updates.started(app.getPath('userData')));
  win.on('closed', () => { win = null; });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } else openLauncher(); });
  app.whenReady().then(() => {
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    account = read('account.json', null);
    library = read('library.json', {});
    catalog = account ? read('catalog.json', null) : null;
    openLauncher();
    refresh();
    setInterval(refresh, 8000);
    checkUpdate();
    app.on('activate', () => { if (!win) openLauncher(); });
  });
  app.on('window-all-closed', () => app.quit());
}
