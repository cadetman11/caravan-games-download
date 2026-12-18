'use strict';
/* Oasis by Caravan Games: launcher, library and free game store.
   Keeps the old launcher's Arabian Nights downloads (incremental site-manifest.json sync) and updates. */
const { app, BrowserWindow, ipcMain, net, protocol, session, shell, Menu, dialog, nativeImage, Notification, clipboard, systemPreferences } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { spawn, execFile } = require('child_process');
const config = require('./config');
const serverAddress = require('./server-address');
const games = require('./games');
const updates = require('./updates');
const gameBackup = require('./game-backup');
const catalog = require('./catalog');
const { Downloads } = require('./downloads');
const installers = require('./installers');
const scanner = require('./library-scan');
const biometric = require('./biometric');
const system = require('./system');
const overlay = require('./overlay');
const achievementHook = require('./achievement-hook');

const VERSION = config.VERSION;
const DEFAULT_SERVER = config.SERVER;
let server = DEFAULT_SERVER;
const LEGACY = config.LEGACY;
if (config.DATA_ENV) app.setPath('userData', config.DATA_ENV);

// The studio's own games. Only these are ever signed in for the player.
const BUILT_IN = [
  { id: 'jerusalem', kind: 'web', name: 'Arabian Nights', url: 'https://road-to-jerusalem.onrender.com/', offline: true, flagship: true, studio: 'Caravan Games',
    blurb: 'A 3D sword-fighting adventure around Jerusalem, about 1170. Errands, a long story, houses to buy, and quests with friends.',
    description: 'Ride into the Holy Land of about 1170. Arabian Nights is a 3D open-world adventure: take errands from the people of the city, fight with sword and shield, follow a long story, buy a house, and join quests with friends. It runs on Three.js, downloads once, then plays offline.',
    tags: ['Adventure', 'Open World', 'Sword Fighting', 'Story', 'Free'], controllerSupport: 'partial', steamDeck: 'unknown',
    art: 'art/jerusalem.svg', cover: 'art/covers/jerusalem.svg', banner: 'art/banners/jerusalem.svg', license: 'Caravan Games', licenseFile: 'Caravan Games studio game' },
  { id: 'age-of-sail', kind: 'upcoming', name: 'Age of Sail', url: '', offline: false, flagship: true, studio: 'Caravan Games',
    blurb: 'Command a tall ship on the golden seas of the age of sail. The next flagship from Caravan Games.',
    description: 'The next flagship title from Caravan Games. Take command of a tall ship, read the wind, run out the guns and make your name on the trade routes of the age of sail. In development — follow it here and in the Oasis store for the first build.',
    tags: ['Naval', 'Adventure', 'Open World', 'In development', 'Caravan Games'], controllerSupport: 'unknown', steamDeck: 'unknown',
    art: 'art/age-of-sail.svg', cover: 'art/covers/age-of-sail.svg', banner: 'art/banners/age-of-sail.svg', license: 'Caravan Games', licenseFile: 'Caravan Games studio game' },
  { id: 'casino', kind: 'web', name: 'Play Chip Casino', url: (LEGACY || config.OLD_LIVE) + '/', offline: false, needsNet: true, studio: 'Caravan Games',
    blurb: 'Cards, tables, races, poker and more with pretend chips, never real money. Shared with friends, so it needs the internet.',
    description: 'Cards, tables, races, poker and more with pretend chips, never real money. Play Chip Casino is shared with friends, so it needs the internet.', tags: ['Casino', 'Cards', 'Multiplayer', 'Free'], controllerSupport: 'none', steamDeck: 'unknown',
    art: 'art/casino.svg', license: 'Caravan Games', licenseFile: 'Caravan Games studio game' },
];

protocol.registerSchemesAsPrivileged([
  { scheme: 'game', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'store', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const file = (...parts) => path.join(app.getPath('userData'), ...parts);
const read = (name, otherwise) => { try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return otherwise; } };
const write = (name, value) => { fs.mkdirSync(path.dirname(file(name)), { recursive: true }); fs.writeFileSync(file(name), JSON.stringify(value), { mode: 0o600 }); };

const logger = system.makeLogger(file('logs', 'main.log'));
// Launcher updates made before 3.0.1 cannot carry the UI font files, so copy them from the installed app once.
function restoreFonts() {
  try {
    const from = path.join(process.resourcesPath || '', 'app', 'ui', 'fonts');
    const to = path.join(__dirname, 'ui', 'fonts');
    if (!process.resourcesPath || from === to || !fs.existsSync(from)) return;
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from))
      if (name.endsWith('.woff2') && !fs.existsSync(path.join(to, name))) fs.copyFileSync(path.join(from, name), path.join(to, name));
  } catch { /* the UI falls back to the system fonts */ }
}
restoreFonts();
let win = null, crashWin = null;
let ticket = null, online = false;
let account = null;        // { name, key, session }
let profile = null;        // from the Oasis server: bio, avatar, background, equipped, unlocked, playtime, lastPlayed, owner
let hook = null;           // local achievement hook for games that Oasis starts
let launches = {}, days = {};   // per game: times started, and days with play time (YYYY-MM-DD)
let release = null;        // newest GitHub release, read from the release page
let releaseDownload = { busy: false, path: '', bytes: 0, verified: '', error: '' };
let library = {};          // id -> { game, at } for downloaded web games and old programs
let storeLib = {};         // id -> { addedAt, state, file, kind, run, version }
let external = [];         // added external games
let settings = { language: '', speedLimitKB: 0, overlay: false, overlaySafe: true, biometricEnabled: false, biometricConfirm: false, offline: false, lastVersion: '', welcomeDone: false, guest: false, installDir: '' };
let legacyCatalog = null;  // the old server list, kept from the last install
let found = null, chatWith = '', chat = null;
let scanFound = null, scanning = false;
let bioAvail = { available: false, label: '' };
let keyLayout = { layout: 'us', label: 'us', source: 'default' };
let downloads = null;
const windows = new Map();       // game id -> BrowserWindow (web games)
const running = new Map();       // game id -> stop function for spawned programs
const launchedAt = {};           // id -> start time for play time
const busy = new Map();          // id -> text while installing or checking
const lastPlayed = {};
const notes = () => read('notes.json', { text: '' });

/* Errors shown to players are always plain sentences, never raw system text. */
function plainError(e, fallback) {
  const msg = String((e && e.message) || e || '').trim();
  if (!msg) return fallback;
  if (/^(Error|TypeError|ReferenceError|SyntaxError|RangeError|FetchError)\b/.test(msg)) return fallback;
  if (/^[A-Z][^:\n]{3,140}\.$/.test(msg)) return msg;
  return fallback;
}

const defaultGamesDir = () => file('games');
const installBase = () => ((settings.installDir && path.isAbsolute(settings.installDir)) ? settings.installDir : defaultGamesDir());
/* Each game keeps the folder it was installed into, so changing the install folder never hides old games. */
function gameFolder(id) {
  const rec = (library[id] && library[id].dir) || (storeLib[id] && storeLib[id].dir);
  if (rec) return rec;
  const base = installBase();
  if (base !== defaultGamesDir() && fs.existsSync(path.join(base, id))) return path.join(base, id);
  return path.join(defaultGamesDir(), id);
}
const backupFolder = id => file('backups', id);
const pendingDir = () => file('downloads');
function ensureWritableDir(dir) {
  if (!dir || typeof dir !== 'string' || !path.isAbsolute(dir)) return false;
  try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; }
}
async function dirSize(folder) {
  let total = 0, entries = [];
  try { entries = await fs.promises.readdir(folder, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(folder, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) total += await dirSize(p);
    else if (e.isFile()) { try { total += (await fs.promises.stat(p)).size; } catch { /* file vanished */ } }
  }
  return total;
}

/* ---------- accounts and the Oasis server ---------- */
function storeLanguage() {
  return settings.language || system.pickLanguage([app.getLocale(), process.env.LANG, process.env.LC_ALL].filter(Boolean));
}
const uiTextCache = {};
function uiText(key) {
  const code = storeLanguage();
  if (!uiTextCache[code]) {
    try { uiTextCache[code] = JSON.parse(fs.readFileSync(path.join(__dirname, 'ui', 'i18n', code + '.json'), 'utf8')); }
    catch { uiTextCache[code] = {}; }
  }
  if (uiTextCache[code][key]) return uiTextCache[code][key];
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'ui', 'i18n', 'en.json'), 'utf8'))[key] || key; } catch { return key; }
}
async function post(base, route, body, token = '') {
  const headers = { 'Content-Type': 'application/json', 'X-Oasis-Lang': storeLanguage() };
  if (token) headers.Authorization = 'Bearer ' + token;
  const reply = await net.fetch(base + route, { method: 'POST', headers, body: JSON.stringify(body || {}), cache: 'no-store' });
  return { status: reply.status, data: await reply.json().catch(() => ({})) };
}
async function get(base, route, token = '') {
  const headers = { 'X-Oasis-Lang': storeLanguage() };
  if (token) headers.Authorization = 'Bearer ' + token;
  const reply = await net.fetch(base + route, { headers, cache: 'no-store' });
  return { status: reply.status, data: await reply.json().catch(() => ({})) };
}
const api = (route, opts = {}) => (opts.method === 'GET' || !opts.body
  ? get(server, route, opts.token ?? ticket)
  : (async () => {
    const headers = { 'Content-Type': 'application/json', 'X-Oasis-Lang': storeLanguage() };
    const token = opts.token ?? ticket;
    if (token) headers.Authorization = 'Bearer ' + token;
    const reply = await net.fetch(server + route, { method: opts.method || 'POST', headers, body: JSON.stringify(opts.body), cache: 'no-store' });
    return { status: reply.status, data: await reply.json().catch(() => ({})) };
  })());

const normalizeServerAddress = value => serverAddress.normalize(value);
async function testServerAddress(value) { return serverAddress.test((address, options) => net.fetch(address, options), value, { publicDefault: config.LIVE }); }
function setServerAddress(value) {
  const raw = String(value || '').trim();
  const address = raw ? normalizeServerAddress(raw) : DEFAULT_SERVER;
  if (!address) return { errorKey: 'settings.serverInvalid' };
  if (address === server) return { ok: true, address, changed: false };
  account = ticket = profile = found = chat = null; chatWith = ''; friendsCache = [];
  try { fs.rmSync(file('account.json'), { force: true }); } catch { /* ignore */ }
  server = address;
  settings.server = address === DEFAULT_SERVER ? '' : address;
  write('settings.json', settings);
  online = false;
  pendingNote = uiText('settings.serverSavedSignIn');
  tell();
  return { ok: true, address, changed: true };
}

function adoptSession(data, note) {
  ticket = data.session;
  account = { name: data.name, key: data.key || account?.key || '', session: data.session };
  write('account.json', account);
  if (data.account) profile = data.account;
  if (settings.guest) { settings.guest = false; write('settings.json', settings); }
  online = true;
  if (note) pendingNote = note;
  return {};
}
let pendingNote = '';

/** Sign in (or make an account, like the old launcher). Falls back to the old casino server for older accounts. */
async function signIn(name, password, newPassword) {
  const clean = String(name || '').trim();
  const same = account && account.name.toLowerCase() === clean.toLowerCase();
  try {
    let res = await post(server, '/api/oasis/signin', { name: clean, password, key: same && !password ? account.key : '' });
    if (res.status === 404 && password && String(password).length >= 8) {
      res = await post(server, '/api/oasis/register', { name: clean, password });
      if (res.status === 200) { return adoptSession(res.data); }
    }
    if (res.status === 200) return adoptSession(res.data);
    // older account on the old casino server: sign in there, then make the same account on Oasis
    if (LEGACY && LEGACY !== server && (server === config.LIVE || server === config.OLD_LIVE) && res.status === 404 && password) {
      const old = await post(LEGACY, '/api/studio/signin', { name: clean, password, newPassword });
      if (old.status === 200) {
        let made = await post(server, '/api/oasis/register', { name: clean, password });
        if (made.status === 409) made = await post(server, '/api/oasis/signin', { name: clean, password });
        if (made.status === 200) return adoptSession(made.data, 'Your Caravan Games account now works on Oasis.');
      }
    }
    if (res.status === 404) return { error: res.data.error || uiText('error.offline') };
    return { error: res.data.error || 'The server could not sign you in.', upgrade: !!res.data.upgrade, status: res.status };
  } catch {
    // No internet: use the account saved on this computer (key sign-in works next time online).
    // Only with an empty password: a typed password must be checked by the server.
    if (account && same && account.key && !String(password || '').trim()) { online = false; return {}; }
    return { error: uiText('error.offline') };
  }
}

/** One call that signs in again with the saved key if the session ran out. */
async function authed(route, opts = {}) {
  if (!account) return { error: uiText('error.signInFirst') || 'Sign in first.' };
  try {
    let res = await api(route, opts);
    if (res.status === 401) {
      const again = await post(server, '/api/oasis/signin', { name: account.name, key: account.key });
      if (again.status !== 200) return { error: again.data.error || 'Sign in again.', status: again.status };
      ticket = again.data.session; account.session = ticket; write('account.json', account);
      res = await api(route, opts);
    }
    online = true;
    if (res.status !== 200) return { error: res.data.error || 'That did not work.', status: res.status };
    return res.data;
  } catch { online = false; return { error: uiText('error.offline') }; }
}

async function refresh() {
  if (!account || settings.offline) { online = false; return; }
  await flushPlaytime();
  const me = await authed('/api/oasis/me');
  if (me && me.account) profile = me.account;
  const fr = await authed('/api/oasis/friends');
  if (fr && fr.friends) friendsCache = fr.friends;
  if (chatWith) {
    const m = await authed('/api/oasis/messages?with=' + encodeURIComponent(chatWith));
    if (m && m.messages) chat = { name: chatWith, messages: m.messages };
  }
}
let friendsCache = [];

async function sendPlaytime() {
  const who = me();
  const mine = pending[who] || {};
  for (const [id, seconds] of Object.entries(mine)) {
    if (seconds < 1) continue;
    const whole = Math.floor(seconds);
    mine[id] = seconds - whole;
    const res = await authed('/api/oasis/playtime', { body: { game: id, seconds: whole } }).catch(() => null);
    if (res && res.playtime) { if (!profile) profile = {}; profile.playtime = res.playtime; profile.lastPlayed = res.lastPlayed; }
  }
  write('played.json', pending);
}
let flushing = false;
async function flushPlaytime() {
  if (flushing || !account || settings.offline || !online) return;
  flushing = true;
  try { await sendPlaytime(); } catch { /* next time */ }
  finally { flushing = false; }
}

/* ---------- what is open, and time played ---------- */
const me = () => (account ? account.name.toLowerCase() : '');
const openIds = () => [...new Set([...windows.keys(), ...running.keys()])];
let tickedAt = Date.now();
let pending = {};
function clock() {
  const now = Date.now(), passed = (now - tickedAt) / 1000;
  tickedAt = now;
  const open = new Set(openIds());
  if (!account || !open.size || passed > 30) return;
  const mine = (pending[me()] ||= {});
  for (const id of open) { mine[id] = (mine[id] || 0) + passed; markDay(id); }
  write('played.json', pending);
}
const played = id => Math.floor((profile?.playtime?.[id] || 0) + (pending[me()]?.[id] || 0));

function faceOf() { return profile?.avatar || ''; }

/* ---------- the game list ---------- */
const storeGames = () => catalog.list(storeLanguage());
function allGames() {
  const listed = BUILT_IN.map(g => catalog.localizeGame(g, storeLanguage()));
  for (const g of legacyCatalog?.games || []) if (/^g-[0-9a-f]{12}$/.test(g.id) && !listed.some(x => x.id === g.id)) listed.push({ ...g, legacy: true });
  for (const [id, kept] of Object.entries(library)) if (!listed.some(g => g.id === id) && kept.game) listed.push(kept.game);
  for (const [id, info] of Object.entries(storeLib)) {
    const g = catalog.find(id, storeLanguage());
    if (g) listed.push({ ...g, addedAt: info.addedAt });
    else listed.push({ id, kind: 'store', name: info.name || id, blurb: '', art: 'art/other.svg', icon: 'art/other.svg' });
  }
  for (const ext of external) listed.push({ ...ext, kind: 'external' });
  return listed;
}
const find = id => allGames().find(g => g.id === id) || catalog.find(id, storeLanguage()) || null;
const activeJob = id => downloads?.list().find(j => j.gameId === id && ['queued', 'downloading', 'paused'].includes(j.state));

function uiGame(g) {
  const job = activeJob(g.id);
  const busyText = busy.get(g.id) || (job ? ({ queued: 'In the download queue', downloading: 'Downloading', paused: 'Download paused' }[job.state] || '') : '');
  const sl = storeLib[g.id];
  const base = {
    id: g.id, kind: g.kind, name: g.name, art: g.art || g.icon || 'art/other.svg', icon: g.icon || g.art || '', cover: g.cover || (g.kind === 'store' ? g.art : '') || '', banner: g.banner || (g.kind === 'store' ? g.cover : '') || '',
    blurb: g.blurb || g.shortDescription || '', description: g.description || '', tags: g.tags || [], builtIn: BUILT_IN.some(b => b.id === g.id),
    flagship: !!g.flagship, studio: g.studio || '', source: g.source || (g.kind === 'store' ? 'oasis' : 'oasis'), needsNet: !!g.needsNet,
    installed: g.kind === 'store' ? !!(sl && sl.run) : g.kind === 'external' ? true : !!library[g.id],
    added: g.kind === 'store' ? !!sl : g.kind === 'external' ? true : !!library[g.id] || !!g.builtIn || !!g.legacy,
    open: windows.has(g.id) || running.has(g.id), busy: busyText, seconds: played(g.id), lastPlayed: lastPlayed[g.id] || profile?.lastPlayed?.[g.id] || 0,
    launches: launches[g.id] || 0, days: (days[g.id] || []).length, reported: hook ? hook.list(g.id) : [],
    controllerSupport: g.controllerSupport || 'unknown', steamDeck: g.steamDeck || 'unknown', developer: g.developer || g.studio || '', waiting: false,
    available: true,
    size: (() => { try { if (g.kind === 'store' && sl && sl.file && fs.existsSync(sl.file)) return fs.statSync(sl.file).size; if (g.kind === 'external' && g.path && fs.existsSync(g.path)) { const st = fs.statSync(g.path); return st.isDirectory() ? 0 : st.size; } } catch { /* size is optional */ } return 0; })(),
  };
  if (g.kind === 'store') {
    Object.assign(base, {
      slug: g.slug, developer: g.developer, authors: g.authors, license: g.license, licenseUrl: g.licenseUrl, projectUrl: g.projectUrl, sourceUrl: g.sourceUrl,
      features: g.features || [], screenshots: g.screenshots || [], downloads: g.downloads, notes: g.notes, licenseFile: g.licenseFile, verifiedAt: g.verifiedAt,
      downloadState: sl?.state || '', file: sl?.file || '', downloadKind: sl?.kind || '', run: sl?.run || null,
      downloadAvailable: g.downloads?.[games.SYSTEM]?.status === 'verified' || g.downloads?.[games.SYSTEM]?.status === 'flatpak',
      downloadInfo: g.downloads?.[games.SYSTEM] || { status: 'pending' },
      busy: busyText || (sl?.state === 'needsInstaller' ? 'Ready to install' : ''),
      downloadError: sl?.error || '',
    });
  }
  if (g.kind === 'external') Object.assign(base, { launch: g.launch, appid: g.appid, path: g.path, needsSteam: !!g.needsSteam, matched: g.matched || '', externalArt: g.art || '' });
  if (g.kind === 'upcoming') base.busy = 'In development';
  if (g.kind === 'web' || g.kind === 'program' || g.kind === 'store') base.files = g.files || undefined;
  return base;
}

function state(note) {
  const jobs = downloads ? downloads.list() : [];
  return {
    account: account ? { name: account.name, face: faceOf(), bio: profile?.bio || '', background: profile?.background || '', equipped: profile?.equipped || {}, unlocked: profile?.unlocked || {}, owner: !!profile?.owner } : null,
    version: VERSION, update, online: online && !settings.offline, offlineMode: !!settings.offline, owner: !!profile?.owner,
    server: { address: server, defaultAddress: DEFAULT_SERVER, custom: server !== DEFAULT_SERVER, publicDefault: DEFAULT_SERVER === config.LIVE },
    release: release && updates.newer(release.version, VERSION) ? { version: release.version, name: release.name, notes: release.notes, url: release.url, publishedAt: release.publishedAt, asset: (() => { const a = updates.assetFor(release.assets, process.platform, process.arch); return a ? { name: a.name, size: a.size, verified: !!a.digest } : null; })() } : null,
    releaseDownload,
    system: games.SYSTEM, platform: process.platform, note: note || pendingNote, people: friendsCache.map(p => ({ ...p, face: p.avatar || '' })),
    found: found && found.map(p => ({ ...p, face: p.avatar || '' })), chatWith, chat,
    games: allGames().map(uiGame),
    store: catalog.list().map(g => {
      const sl = storeLib[g.id];
      const info = g.downloads?.[games.SYSTEM] || { status: 'pending' };
      return { ...g, inLibrary: !!sl, downloadState: sl?.state || '', downloadError: sl?.error || '', run: sl?.run || null,
        downloadInfo: info, downloadAvailable: ['verified', 'flatpak'].includes(info.status), seconds: played(g.id) };
    }),
    storeScores: {},
    downloads: jobs.map(j => ({ id: j.id, gameId: j.gameId, name: j.name, state: j.state, received: j.received, total: j.total, speed: j.state === 'downloading' ? j.speed : 0, error: j.error, kind: j.kind, addedAt: j.addedAt })),
    speedLimitKB: downloads?.speedLimitKB || 0,
    settings: { ...settings, systemLanguage: system.pickLanguage([app.getLocale(), process.env.LANG, process.env.LC_ALL].filter(Boolean)), defaultGamesDir: defaultGamesDir() },
    locale: app.getLocale(),
    biometric: { ...bioAvail, enabled: !!settings.biometricEnabled, confirm: !!settings.biometricConfirm, remember: (account?.key ? account.name : read('lastaccount.json', null)?.name) || '' },
    overlay: overlay.status(), keyboard: keyLayout, scan: scanFound ? { results: scanFound } : null, scanning,
    whatsNew: settings.lastVersion && settings.lastVersion !== VERSION ? changelogSince(settings.lastVersion) : [],
    changelog: changelogSince('0.0.0'),
    patches: read('patches.json', {}),
    logs: { file: logger.file },
  };
}
pendingNote = '';
const tell = note => { if (win && !win.isDestroyed()) win.webContents.send('state', state(note)); };

function changelogSince(seen) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'changelog.json'), 'utf8'));
    return list.filter(e => updates.newer(e.version, seen));
  } catch { return []; }
}

/* ---------- friends and chat ---------- */
function signOut() {
  clock();
  for (const stop of running.values()) stop();
  running.clear();
  for (const w of [...windows.values()]) w.destroy();
  windows.clear();
  // keep the computer's key after signing out so biometric sign-in can use it
  if (account?.key) write('lastaccount.json', { name: account.name, key: account.key });
  account = ticket = profile = found = chat = null; chatWith = ''; friendsCache = [];
  if (settings.guest) { settings.guest = false; write('settings.json', settings); }
  fs.rmSync(file('account.json'), { force: true });
  tell();
}

/* ---------- serving downloaded web games ---------- */
const TYPES = { '.html': 'text/html', '.htm': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary' };

async function passOn(request, url) {
  const isPost = request.method === 'POST';
  const base = url.hostname === 'casino' ? (LEGACY || config.OLD_LIVE) : server;
  try {
    const reply = await net.fetch(base + url.pathname + url.search, { method: isPost ? 'POST' : 'GET', cache: 'no-store', signal: request.signal,
      headers: isPost ? { 'Content-Type': 'application/json' } : {}, body: isPost ? await request.arrayBuffer() : undefined });
    return new Response(reply.body, { status: reply.status, headers: { 'Content-Type': reply.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'no-store' } });
  } catch { return new Response('{"error":"No connection to the server."}', { status: 502, headers: { 'Content-Type': 'application/json' } }); }
}
function serve(request) {
  const url = new URL(request.url);
  let name = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!name || name.endsWith('/')) name += 'index.html';
  const hit = library[url.hostname] && games.inside(gameFolder(url.hostname), name);
  const here = hit && !url.pathname.startsWith('/api/') && fs.existsSync(hit) && fs.statSync(hit).isFile();
  if (!here) return url.hostname === 'casino' && library.casino ? passOn(request, url) : new Response('Not found', { status: 404 });
  return new Response(fs.readFileSync(hit), { headers: { 'Content-Type': TYPES[path.extname(hit).toLowerCase()] || 'application/octet-stream' } });
}
function storeAsset(request) {
  const url = new URL(request.url);
  const rel = decodeURIComponent(url.hostname) + '/' + decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const dir = catalog.storeDir();
  const target = path.resolve(dir, rel);
  if (!target.startsWith(path.resolve(dir) + path.sep)) return new Response('Not found', { status: 404 });
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return new Response('Not found', { status: 404 });
  const type = TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream';
  return new Response(fs.readFileSync(target), { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' } });
}

const prepared = new Set();
function home() {
  const partition = 'persist:player-' + encodeURIComponent(account.name.toLowerCase());
  const ses = session.fromPartition(partition);
  if (!prepared.has(partition)) {
    prepared.add(partition);
    ses.protocol.handle('game', serve);
    ses.setPermissionRequestHandler((contents, permission, allow) => allow(['pointerLock', 'fullscreen', 'clipboard-sanitized-write'].includes(permission)));
  }
  return partition;
}
const addressOf = game => (library[game.id] && (game.kind === 'web' || game.kind === 'program') ? `game://${game.id}/index.html` : game.url);

function gameWindow(game, hidden) {
  const address = addressOf(game);
  if (!address) throw new Error('This game has no address.');
  const w = new BrowserWindow({
    width: 1280, height: 800, show: !hidden, title: game.name, backgroundColor: '#000000', autoHideMenuBar: true,
    webPreferences: { partition: home(), preload: path.join(__dirname, 'gamepreload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: !hidden },
  });
  const outside = url => { if (/^https:/.test(url)) shell.openExternal(url); };
  w.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (event, url) => {
    try { if (new URL(url).host !== new URL(address).host) { event.preventDefault(); outside(url); } } catch { event.preventDefault(); }
  });
  w.webContents.on('render-process-gone', (event, details) => crashReport(`The game window for ${game.name} stopped (${details.reason}).`));
  w.loadURL(address).catch(() => {});
  return w;
}

ipcMain.on('account-for-game', event => { event.returnValue = accountFor(event.senderFrame?.url); });
function accountFor(address) {
  if (!account) return null;
  let url;
  try { url = new URL(address); } catch { return null; }
  if (url.protocol === 'game:' ? url.hostname === 'jerusalem' : url.origin === new URL(BUILT_IN[0].url).origin) return { game: 'jerusalem', name: account.name, key: account.key };
  if (url.protocol === 'game:' ? url.hostname === 'casino' : url.origin === new URL(BUILT_IN[2].url).origin) return { game: 'casino', name: account.name, key: account.key };
  return null;
}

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

/* ---------- files of a downloaded game, backups and rollback ---------- */
const recordFile = id => file('manifests', id + '.json');
const siteRecord = id => path.join('manifests', id + '.site.json');
async function record(id) {
  const files = await games.snapshot(gameFolder(id));
  write(path.join('manifests', id + '.json'), files);
}
function saveSiteState(id, result) {
  const name = siteRecord(id);
  if (result && result.mode === 'incremental') write(name, { version: result.version, files: result.files, local: result.local });
  else fs.rmSync(file(name), { force: true });
}
function backupMeta(id) {
  try {
    return { at: Date.now(), version: read(siteRecord(id), null)?.version || '', manifest: read(path.join('manifests', id + '.json'), null), site: read(siteRecord(id), null) };
  } catch { return {}; }
}
/** Before a folder is replaced, keep the working copy as the last good one. */
function keepBackup(id, folder) {
  try {
    if (!fs.existsSync(folder)) return;
    gameBackup.keepBackup(folder, backupFolder(id), file(path.join('backups', id + '.json')), backupMeta(id));
  } catch (e) { logger.error('backup failed ' + id, e); }
}
function addPatch(id, entry) {
  const patches = read('patches.json', {});
  patches[id] = [{ ...entry, at: Date.now() }, ...(patches[id] || [])].slice(0, 10);
  write('patches.json', patches);
}
async function rollbackGame(id) {
  const game = find(id);
  if (!game || !library[id] && !(storeLib[id]?.run)) return { error: 'There is no copy to roll back to.' };
  if (windows.has(id) || running.has(id) || busy.has(id)) return { error: 'Close the game first.' };
  if (!fs.existsSync(backupFolder(id))) return { error: 'No earlier version is saved for this game.' };
  const folder = gameFolder(id);
  try {
    const meta = gameBackup.restoreBackup(folder, backupFolder(id), file(path.join('backups', id + '.json')));
    if (meta?.site) write(siteRecord(id), meta.site);
    if (meta?.manifest) write(path.join('manifests', id + '.json'), meta.manifest);
    addPatch(id, { type: 'rollback', notes: `Rolled back to the previous version${meta?.version ? ' (' + meta.version + ')' : ''}.` });
    tell('Rolled back to the previous version.');
    return {};
  } catch (e) { logger.error('rollback ' + id, e); return { error: plainError(e, 'The rollback did not work. Try again.') }; }
}

/* ---------- downloads of web games (existing behaviour, kept) ---------- */
async function install(id) {
  const game = find(id);
  if (!game || busy.has(id) || windows.has(id) || running.has(id)) return {};
  const progress = text => { busy.set(id, text); tell(); };
  const folder = gameFolder(id), fresh = folder + '.new';
  try {
    progress('Starting the download');
    fs.rmSync(fresh, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    const fetch = (address, options) => net.fetch(address, options);
    let synced = null;
    const before = read(siteRecord(id), null);
    if (game.kind === 'program') await games.installProgram(fetch, game, fresh, progress);
    else {
      const old = fs.existsSync(folder) ? folder : null;
      synced = await games.syncSite(fetch, game.url, fresh, progress, old, before);
    }
    keepBackup(id, folder);   // the old copy stays as the last good one
    if (fs.existsSync(folder)) fs.rmSync(folder, { recursive: true, force: true });
    fs.renameSync(fresh, folder);
    if (game.kind !== 'program') saveSiteState(id, synced);
    library[id] = { game: { ...game, waiting: false }, at: Date.now(), dir: folder };
    write('library.json', library);
    await record(id);
    if (synced) addPatch(id, { type: 'install', version: synced.version || '', notes: `Downloaded ${synced.mode === 'incremental' ? `${synced.downloaded} changed files (${synced.reused} kept)` : 'the full game'}.` });
    progress('Fetching your saved game');
    await fetchSave(game);
    return {};
  } catch (e) {
    logger.error('install ' + id, e);
    fs.rmSync(fresh, { recursive: true, force: true });
    return { error: plainError(e, 'The download did not finish. Check your internet and try again.') };
  } finally { busy.delete(id); tell(); }
}

async function uninstall(id) {
  const game = find(id);
  if (!game) return {};
  if (game.kind === 'store') {
    const sl = storeLib[id];
    if (!sl) return {};
    const answer = await dialog.showMessageBox(win, { type: 'question', buttons: ['Remove', 'Keep'], cancelId: 1,
      message: `Remove ${game.name} from this computer?`, detail: 'The downloaded files are deleted. Your save files stay.' });
    if (answer.response !== 0) return {};
    if (downloads) for (const j of downloads.list().filter(j => j.gameId === id)) downloads.remove(j.id);
    fs.rmSync(gameFolder(id), { recursive: true, force: true });
    if (sl.file) fs.rmSync(sl.file, { force: true });
    fs.rmSync(recordFile(id), { force: true });
    delete storeLib[id]; write('storelib.json', storeLib); tell(); return {};
  }
  if (game.kind === 'external') {
    external = external.filter(e => e.id !== id); write('external.json', external); tell(); return {};
  }
  if (!library[id] || windows.has(id) || running.has(id)) return {};
  const answer = await dialog.showMessageBox(win, { type: 'question', buttons: ['Remove', 'Keep'], cancelId: 1,
    message: `Remove ${game.name} from this computer?`, detail: game.kind === 'program' ? 'The downloaded program is deleted.' : 'Your saved progress stays.' });
  if (answer.response !== 0) return {};
  fs.rmSync(gameFolder(id), { recursive: true, force: true });
  fs.rmSync(recordFile(id), { force: true });
  fs.rmSync(file(siteRecord(id)), { force: true });
  delete library[id];
  write('library.json', library);
  tell();
  return {};
}

async function verify(id) {
  const game = find(id);
  if (!game) return {};
  if (game.kind === 'external' || game.kind === 'upcoming') return { said: 'Nothing to check for this game.' };
  if (busy.has(id) || windows.has(id) || running.has(id)) return {};
  busy.set(id, 'Verifying files'); tell();
  try {
    if (game.kind === 'store') {
      const sl = storeLib[id];
      if (!sl) return { error: 'Add and download the game first.' };
      const recorded = read(path.join('manifests', id + '.json'), null);
      const folder = gameFolder(id);
      if (sl.run && sl.run.type === 'flatpak') return { said: 'Flatpak keeps its own files. Run "flatpak repair" if the game breaks.' };
      if (sl.run && fs.existsSync(folder)) {
        const bad = recorded ? await games.damaged(folder, recorded) : (fs.existsSync(folder) ? [] : ['*']);
        if (!bad.length) return { said: `All ${Object.keys(recorded || {}).length || 'the'} files are fine.` };
      }
      if (sl.file) {
        if (fs.existsSync(sl.file) && fs.statSync(sl.file).size > 0) return { said: `The download is in place (${(fs.statSync(sl.file).size / 1e6).toFixed(1)} MB). Use "Re-download" to repair it.` };
        if (!settings.offline && online) { await storeInstall(id, {}); return { said: 'The download was missing, so it was downloaded again.' }; }
        return { error: 'The downloaded file is missing. Go online and download again.' };
      }
      return { error: 'No files were recorded for this game. Download it again to repair it.' };
    }
    const recorded = read(path.join('manifests', id + '.json'), null);
    let bad = [];
    try { if (recorded) bad = await games.damaged(gameFolder(id), recorded); } finally { busy.delete(id); tell(); }
    if (recorded && !bad.length) return { said: `All ${Object.keys(recorded).length} files are fine.` };
    const msg = recorded ? `${bad.length} ${bad.length === 1 ? 'file is' : 'files are'} damaged or missing.` : 'This copy was downloaded before files could be checked.';
    if (!online || settings.offline) return { error: msg + ' Go online and verify again to repair it.' };
    if (game.kind === 'program') {
      const answer = await dialog.showMessageBox(win, { type: 'question', buttons: ['Download again', 'Cancel'], cancelId: 1, message: msg, detail: `Downloading ${game.name} again replaces its folder, including saves inside it. The last good copy is kept for rollback.` });
      if (answer.response !== 0) return {};
    }
    const result = await install(id);
    return result.error ? result : { said: msg + ' The game was downloaded again.' };
  } finally { if (busy.get(id) === 'Verifying files') busy.delete(id); tell(); }
}

async function refreshCopy(game) {
  const folder = gameFolder(game.id), fresh = folder + '.new';
  busy.set(game.id, 'Checking for a new version'); tell();
  try {
    fs.rmSync(fresh, { recursive: true, force: true });
    const stop = AbortSignal.timeout(20000);
    const old = fs.existsSync(folder) ? folder : null;
    const before = read(siteRecord(game.id), null);
    const result = await games.syncSite((address, options) => net.fetch(address, { ...options, signal: stop }), game.url, fresh, () => {}, old, before);
    if (result && result.mode === 'incremental' && before && before.version === result.version && result.downloaded === 0) {
      fs.rmSync(fresh, { recursive: true, force: true });
      return;
    }
    keepBackup(game.id, folder);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.renameSync(fresh, folder);
    saveSiteState(game.id, result);
    library[game.id] = { game: { ...game, waiting: false }, at: Date.now() };
    write('library.json', library);
    await record(game.id);
    const ver = result.version || 'new version';
    if (!before || before.version !== result.version) addPatch(game.id, { type: 'update', version: ver, notes: `Updated to ${ver}: ${result.mode === 'incremental' ? `${result.downloaded || 0} files changed` : 'full copy'}. You can roll back to the previous version in the game page.` });
  } catch { fs.rmSync(fresh, { recursive: true, force: true }); }
  finally { busy.delete(game.id); }
}

/* ---------- store downloads and installers ---------- */
function downloadEvent(game, platform) {
  if (!online || settings.offline) return;
  api('/api/oasis/downloads/event', { body: { game, platform } }).catch(() => {});
}

async function confirmGate(details) {
  if (!settings.biometricConfirm) return null;
  if (bioAvail.available && settings.biometricEnabled) {
    const res = await biometric.verify('Confirm this free game on Oasis');
    if (res.ok) return null;
    if (!res.unavailable) return res.error || 'Not confirmed.';
  } else if (!details.password) {
    return { needPassword: true };
  } else {
    if (!account) return 'Sign in first.';
    try {
      const check = await post(server, '/api/oasis/signin', { name: account.name, password: details.password });
      if (check.status !== 200) return 'That password is not right.';
      if (check.data.session) { ticket = check.data.session; account.session = ticket; write('account.json', account); }
    } catch { return 'No connection to check your password. Try again online.'; }
  }
  return null;
}

async function storeAdd(id) {
  const game = catalog.find(id, storeLanguage());
  if (!game) return { error: 'That game is not in the Oasis store.' };
  if (!storeLib[id]) { storeLib[id] = { addedAt: Date.now(), state: 'added' }; write('storelib.json', storeLib); }
  tell();
  return {};
}

async function storeInstall(id, details = {}) {
  const game = catalog.find(id, storeLanguage());
  if (!game) return { error: 'That game is not in the Oasis store.' };
  if (busy.has(id)) return {};
  if (settings.offline) return { error: 'You are offline. Turn off offline mode to download.' };
  if (games.SYSTEM === 'mac' && process.arch !== 'arm64' && game.slug === '0ad') { /* still allow; the download is arm64 and will not run */ }
  const gate = await confirmGate(details);
  if (gate) return typeof gate === 'string' ? { error: gate } : gate;
  const d = game.downloads?.[games.SYSTEM];
  if (!d || !['verified', 'flatpak'].includes(d.status)) return { error: `There is no verified download for ${game.name} on this computer yet. ${d?.note || 'See ' + game.projectUrl}` };
  if (!storeLib[id]) { storeLib[id] = { addedAt: Date.now() }; }
  if (d.status === 'flatpak') {
    busy.set(id, 'Installing with Flatpak'); tell();
    try { storeLib[id] = { ...storeLib[id], state: 'installing', name: game.name }; write('storelib.json', storeLib); }
    finally { busy.delete(id); }
    tell();
    try {
      const res = await installers.flatpakInstall(d.ref);
      storeLib[id] = { ...storeLib[id], state: 'installed', run: res.run, version: game.slug, label: d.label || '', addedAt: storeLib[id].addedAt || Date.now() };
      write('storelib.json', storeLib);
      downloadEvent(id, 'linux');
      tell();
      return {};
    } catch (e) { logger.error('flatpak ' + id, e); storeLib[id].state = 'added'; write('storelib.json', storeLib); return { error: plainError(e, 'Flatpak could not install the game.') }; }
  }
  if (d.kind === 'dmg' && games.SYSTEM !== 'mac') return { error: 'That download is for a Mac.' };
  if (['exe', 'msi'].includes(d.kind) && games.SYSTEM !== 'win') return { error: 'That download is for Windows.' };
  if (!['mac', 'win', 'linux'].includes(games.SYSTEM)) return { error: 'This kind of computer is not supported.' };
  storeLib[id] = { ...storeLib[id], state: 'downloading', name: game.name };
  write('storelib.json', storeLib);
  downloads.add({ id: id, gameId: id, name: game.name, url: d.url, kind: d.kind, version: game.slug, extra: { platform: games.SYSTEM } });
  tell();
  return {};
}

async function handleDownloadDone(job) {
  if (!job.id.startsWith('store-')) return;
  const id = job.gameId, game = catalog.find(id);
  if (!game) return;
  const sl = storeLib[id] || { addedAt: Date.now() };
  busy.set(id, 'Installing'); tell();
  try {
    if (installers.INSTALLERS[job.kind]) {
      storeLib[id] = { ...sl, state: 'needsInstaller', file: job.file, kind: job.kind, name: game.name };
      write('storelib.json', storeLib);
      downloadEvent(id, games.SYSTEM);
      tell('Download finished. Press Install to open the installer.');
      return;
    }
    // archive or AppImage: unpack into the game folder and remember how to start it
    const folder = gameFolder(id);
    if (fs.existsSync(folder)) keepBackup(id, folder);
    const run = await installers.prepareArchive(job, folder, game, logger.info);
    if (!run) throw new Error('Nothing to start in that download.');
    const dlLabel = (game.downloads && game.downloads[games.SYSTEM] && game.downloads[games.SYSTEM].label) || '';
    storeLib[id] = { ...sl, state: 'installed', file: job.file, kind: job.kind, name: game.name, run, dir: folder, label: dlLabel, addedAt: sl.addedAt || Date.now() };
    write('storelib.json', storeLib);
    try { await record(id); } catch { /* folders with many files: best effort */ }
    addPatch(id, { type: 'install', version: game.slug, notes: `Installed ${game.name} from the Oasis store.` });
    downloadEvent(id, games.SYSTEM);
    tell(`${game.name} is installed.`);
  } catch (e) {
    logger.error('install download ' + id, e);
    const msg = plainError(e, 'The download finished, but installing failed. Try again.');
    storeLib[id] = { ...sl, state: 'error', error: msg, file: job.file, kind: job.kind, name: game.name };
    write('storelib.json', storeLib);
    tell(msg);
  } finally { busy.delete(id); tell(); }
  if (id === 'store-flightgear' || id === 'store-0ad' || id === 'store-veloren') fetchSave({ id });
}

async function storeOpenInstaller(id) {
  const sl = storeLib[id], game = catalog.find(id);
  if (!sl || !sl.file) return { error: 'The installer has not been downloaded.' };
  const res = await installers.openInstaller(sl.kind, sl.file);
  if (res.error) return { error: res.error };
  if (res.installed) storeLib[id] = { ...sl, state: 'installed', run: { type: 'app', file: res.installed } };
  else if (res.opened) storeLib[id] = { ...sl, state: 'installer-opened' };
  write('storelib.json', storeLib);
  tell(res.note || '');
  return res.note ? { said: res.note } : {};
}

/* ---------- starting games ---------- */
/* ---------- achievements Oasis can see itself ---------- */
function todayKey(t = Date.now()) { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function markDay(id) {
  const k = todayKey(), list = Array.isArray(days[id]) ? days[id] : [];
  if (!list.includes(k)) { list.push(k); days[id] = list.slice(-400); write('days.json', days); }
}
function noteLaunch(id) {
  launches[id] = (launches[id] || 0) + 1;
  write('launches.json', launches);
  markDay(id);
}
function achievementEnv(id) {
  const url = hook && hook.url();
  return url ? { OASIS_ACHIEVEMENT_URL: url, OASIS_GAME_ID: id } : {};
}

function spawnDetached(filePath, args = [], opts = {}) {
  const child = spawn(filePath, args, { cwd: opts.cwd || path.dirname(filePath), stdio: 'ignore', detached: true, windowsHide: false, shell: !!opts.shell, env: { ...process.env, ...(opts.env || {}) } });
  let ended = false;
  const done = () => { if (!ended) { ended = true; opts.ended && opts.ended(); } };
  child.on('exit', done); child.on('error', done);
  const stop = () => {
    try {
      if (games.SYSTEM === 'win') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
      else process.kill(-child.pid, 'SIGTERM');
    } catch { /* already closed */ }
  };
  try { child.unref(); } catch { /* ignore */ }
  return stop;
}

async function isRunning(procName) {
  return new Promise(resolve => {
    const cmd = games.SYSTEM === 'win' ? 'tasklist' : 'pgrep';
    const args = games.SYSTEM === 'win' ? ['/FI', `IMAGENAME eq ${procName}`] : ['-x', procName];
    execFile(cmd, args, { timeout: 4000, windowsHide: true }, (err, out) => resolve(!err && String(out).toLowerCase().includes(procName.toLowerCase())));
  });
}

/** Starts Steam quietly in the background when a Steam game needs it. */
async function ensureSteamRunning() {
  if (await isRunning('steam')) return { running: true };
  try {
    if (games.SYSTEM === 'mac') { spawn('open', ['-gja', 'Steam'], { detached: true, stdio: 'ignore' }).unref(); }
    else if (games.SYSTEM === 'win') {
      const reg = await new Promise(r => execFile('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamExe'], { windowsHide: true }, (e, out) => r(e ? '' : String(out))));
      const m = /SteamExe\s+REG_SZ\s+(.+)/.exec(reg);
      const exe = (m ? m[1].trim().replace(/\\\\/g, '\\').replace(/\//g, '\\') : path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Steam', 'steam.exe'));
      spawn(exe, ['-silent'], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('steam', ['-silent'], { detached: true, stdio: 'ignore' }).unref();
    }
    await new Promise(r => setTimeout(r, 2500));
    return { running: true, started: true };
  } catch (e) { logger.error('ensureSteamRunning', e); return { running: false }; }
}

async function launchExternalGame(game) {
  const l = game.launch || {};
  if (l.type === 'steam') {
    await ensureSteamRunning();
    await shell.openExternal(`steam://rungameid/${l.appid}`);
    return 'Steam is starting the game in the background.';
  }
  if (l.type === 'url') { await shell.openExternal(l.url); return 'The game store is opening the game.'; }
  if (l.type === 'app') {
    if (games.SYSTEM !== 'mac') return 'This app only starts on a Mac.';
    const stop = spawn('/usr/bin/open', ['-W', '-n', l.file], { detached: true, stdio: 'ignore' });
    return { stop };
  }
  if (l.type === 'cmd') {
    const child = spawn('sh', ['-c', l.cmd], { detached: true, stdio: 'ignore', env: { ...process.env, ...achievementEnv(game.id) } });
    return { stop: () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* ignore */ } } };
  }
  if (l.type === 'run' && l.file && fs.existsSync(l.file)) {
    if (games.SYSTEM !== 'win') fs.chmodSync(l.file, 0o755);
    const stop = spawnDetached(l.file, l.args || [], { cwd: path.dirname(l.file), env: achievementEnv(game.id) });
    return { stop };
  }
  return { error: 'Oasis cannot find how to start this game.' };
}

async function play(id) {
  const game = find(id);
  if (!game) return {};
  if (windows.has(id)) { windows.get(id).focus(); return {}; }
  if (busy.has(id)) return { error: busy.get(id) + '. Wait for it to finish.' };
  if (game.kind === 'upcoming') return { error: `${game.name} is not out yet. It is in development at Caravan Games.` };
  if (running.has(id)) return {};
  try {
    if (game.kind === 'external') {
      const res = await launchExternalGame(game);
      if (typeof res === 'string') { addPlayTime(id, 1); noteLaunch(id); lastPlayed[id] = Date.now(); tell(res); return {}; }
      if (res?.error) return res;
      running.set(id, res.stop || (() => {}));
      noteLaunch(id); lastPlayed[id] = Date.now(); clock(); refresh(); tell();
      return {};
    }
    if (game.kind === 'store') {
      const sl = storeLib[id];
      if (!sl) return { error: 'Add the game to your library and install it first.' };
      if (sl.run) {
        if (sl.run.type === 'flatpak') {
          const child = spawn('flatpak', ['run', sl.run.ref], { stdio: 'ignore', detached: true, env: { ...process.env, ...achievementEnv(id) } });
          child.on('exit', () => { clock(); running.delete(id); refresh(); tell(); });
          child.on('error', () => { clock(); running.delete(id); refresh(); tell(); });
          running.set(id, () => { try { child.kill('SIGTERM'); } catch { /* ignore */ } });
        } else if (sl.run.type === 'app') {
          if (games.SYSTEM !== 'mac') return { error: 'This copy is a Mac app.' };
          const child = spawn('/usr/bin/open', ['-W', '-n', sl.run.file], { stdio: 'ignore' });
          child.on('exit', () => { clock(); running.delete(id); refresh(); tell(); });
          running.set(id, () => execFile('/usr/bin/pkill', ['-f', `^${(sl.run.file + '/Contents/MacOS/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`], () => {}));
        } else {
          if (!sl.run.file || !fs.existsSync(sl.run.file)) return { error: 'The game files are missing. Use "Verify files" or install it again.' };
          if (games.SYSTEM !== 'win') fs.chmodSync(sl.run.file, 0o755);
          const stop = spawnDetached(sl.run.file, sl.run.args || [], { env: achievementEnv(id), ended: () => { clock(); running.delete(id); refresh(); tell(); } });
          running.set(id, stop);
        }
        noteLaunch(id); lastPlayed[id] = Date.now(); clock(); refresh(); tell();
        return {};
      }
      if (['needsInstaller', 'installer-opened', 'error'].includes(sl.state) || sl.file) return storeOpenInstaller(id);
      return { error: 'Press Install to download the game first.' };
    }
    if (game.kind === 'program') {
      if (!library[id]) return { error: 'Install the game first.' };
      if (!running.has(id)) {
        const stop = games.startProgram(library[id].game, gameFolder(id), () => { clock(); running.delete(id); refresh(); tell(); }, achievementEnv(id));
        noteLaunch(id); lastPlayed[id] = Date.now();
        clock();
        running.set(id, stop);
      }
    } else {
      if (!account) return { error: 'Sign in first.' };
      if (game.needsNet && (!online || settings.offline)) return { error: `${game.name} is shared with friends, so it needs the internet.` };
      if (!library[id] && (!online || settings.offline)) return { error: 'This game is not downloaded, so it needs the internet.' };
      if (library[id] && online && !settings.offline && game.offline) await refreshCopy(game);
      if (!account || windows.has(id)) return {};
      const w = gameWindow(game);
      noteLaunch(id); lastPlayed[id] = Date.now();
      clock();
      windows.set(id, w);
      w.on('closed', () => { clock(); windows.delete(id); refresh(); tell(); });
    }
  } catch (e) { logger.error('play ' + id, e); return { error: plainError(e, 'The game did not start. Try again.') }; }
  refresh(); tell();
  return {};
}
function addPlayTime(id, seconds) { const mine = (pending[me()] ||= {}); mine[id] = (mine[id] || 0) + seconds; write('played.json', pending); }

function stopGame(id) {
  const w = windows.get(id);
  if (w) { w.close(); setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, 3000); }
  running.get(id)?.();
  running.delete(id);
  clock(); refresh(); tell();
  return {};
}
function browse(id) {
  const folder = gameFolder(id);
  if (storeLib[id]?.file && fs.existsSync(storeLib[id].file)) return shell.showItemInFolder(storeLib[id].file) || {};
  if (!fs.existsSync(folder)) return { error: 'The folder could not be opened.' };
  return shell.openPath(folder).then(problem => (problem ? { error: 'The folder could not be opened.' } : {}));
}

/* ---------- scanning the computer ---------- */
async function scanInstalled() {
  if (scanning) return {};
  scanning = true; tell();
  try {
    const known = [...catalog.list(), ...BUILT_IN];
    scanFound = await scanner.scan({ platform: process.platform, catalogGames: known, log: logger.info });
    for (const f of scanFound) if (external.some(e => e.id === f.id)) f.added = true;
    logger.info(`scan found ${scanFound.length} games`);
    return {};
  } catch (e) { logger.error('scan', e); return { error: 'The scan did not finish. Try again.' }; }
  finally { scanning = false; tell(); }
}
function addFound(ids) {
  if (!scanFound) return {};
  const wanted = ids === 'all' ? scanFound.map(f => f.id) : (Array.isArray(ids) ? ids : [ids]);
  if (!wanted.includes && !Array.isArray(wanted)) return {};
  let added = 0;
  for (const f of scanFound) {
    if (!wanted.includes(f.id) || external.some(e => e.id === f.id)) continue;
    external.push({ ...f, addedAt: Date.now() });
    added++;
  }
  if (added) tell(`${added} ${added === 1 ? 'game' : 'games'} added to your library.`);
  return {};
}
async function addExternalManually(details) {
  const name = String(details.name || '').trim().slice(0, 80), p = String(details.path || '').trim();
  if (!name || !p || !fs.existsSync(p)) return { error: 'Choose a game file or app that exists.' };
  const id = 'ext-' + crypto.createHash('sha1').update('manual|' + p).digest('hex').slice(0, 10);
  const stat = fs.statSync(p);
  const launch = stat.isDirectory() && p.endsWith('.app') ? { type: 'app', file: p } : { type: 'run', file: p };
  external.push({ id, name, source: 'standalone', path: p, launch, art: '', tags: ['standalone'], controllerSupport: 'unknown', steamDeck: 'unknown', addedAt: Date.now() });
  write('external.json', external); tell(); return {};
}
function pickExternalFile() {
  return dialog.showOpenDialog(win, { title: 'Choose a game', properties: ['openFile', 'openDirectory'] }).then(async picked => {
    if (picked.canceled || !picked.filePaths[0]) return {};
    const p = picked.filePaths[0];
    return { pickedPath: p, pickedName: path.basename(p).replace(/\.(app|exe|sh|AppImage)$/i, '') };
  });
}

/* ---------- newer launchers ---------- */
async function checkUpdate() {
  const fetch = (address, options) => net.fetch(address, options);
  let have = '';
  try {
    const got = await updates.check(fetch, VERSION);
    update = { version: got ? got.version : '', busy: false };
    if (got) have = got.version;
  } catch { update = { ...update, busy: false }; }
  let latest = null;
  try {
    const got = await updates.latestRelease(fetch);
    release = got;
    if (updates.newer(got.version, VERSION)) latest = got.version;
  } catch { release = release || null; }
  tell();
  if (latest) return { said: 'Update available: ' + latest + '.' };
  if (have) return { said: 'Update available: ' + have + '.' };
  return release ? { said: 'You have the newest launcher.' } : { error: 'Could not check for updates. Try again later.' };
}
async function downloadReleaseUpdate() {
  if (releaseDownload.busy) return {};
  if (!release || !updates.newer(release.version, VERSION)) return { error: 'There is no newer version.' };
  const asset = updates.assetFor(release.assets, process.platform, process.arch);
  if (!asset) return { error: 'There is no update file for this computer in the release.' };
  releaseDownload = { busy: true, path: '', bytes: 0, verified: '', error: '' }; tell();
  try {
    const res = await updates.downloadRelease((address, options) => net.fetch(address, options), asset, file('updates'), (got, total) => {
      releaseDownload = { ...releaseDownload, bytes: got, total };
      if (win && !win.isDestroyed()) tell();
    });
    releaseDownload = { busy: false, path: res.path, bytes: res.bytes, verified: res.verified, error: '' };
    tell();
    return { said: 'The update downloaded and passed its check.' };
  } catch (e) {
    logger.error('download release', e);
    releaseDownload = { busy: false, path: '', bytes: 0, verified: '', error: plainError(e, 'The update did not download. Try again later.') };
    tell();
    return { error: releaseDownload.error };
  }
}
async function openReleaseFile() {
  if (!releaseDownload.path || !fs.existsSync(releaseDownload.path)) return { error: 'Download the update first.' };
  const err = await shell.openPath(releaseDownload.path);
  return err ? { error: 'The update file could not be opened.' } : {};
}
async function takeUpdate() {
  if (update.busy) return {};
  if (windows.size || running.size || busy.size) return { error: 'Stop your games and let downloads finish first.' };
  update = { ...update, busy: true }; tell();
  try {
    await updates.install((address, options) => net.fetch(address, options), VERSION, app.getPath('userData'));
    if (windows.size || running.size || busy.size) return { error: 'The update is ready. It starts the next time you open the launcher.' };
    app.relaunch(); app.exit(0);
  } catch (e) { logger.error('take update', e); return { error: plainError(e, 'The update did not download. Try again later.') }; }
  finally { update = { ...update, busy: false }; tell(); }
  return {};
}

/* ---------- crash reports ---------- */
function crashReport(message) {
  logger.error('renderer: ' + message);
  if (!win || win.isDestroyed()) return;
  dialog.showMessageBox(win, { type: 'error', title: 'Oasis hit a problem', message: String(message).slice(0, 200), detail: logger.read().split('\n').slice(-25).join('\n').slice(-1500), buttons: ['Copy log', 'Close'], defaultId: 0, cancelId: 1 })
    .then(r => { if (r.response === 0) clipboard.writeText(logger.read()); });
}
function showCrashWindow(err) {
  logger.error('crash', err);
  if (crashWin && !crashWin.isDestroyed()) { crashWin.focus(); return; }
  crashWin = new BrowserWindow({ width: 780, height: 560, title: 'Oasis hit a problem', backgroundColor: '#0b0907', autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'ui', 'crashpreload.js'), contextIsolation: true, sandbox: true } });
  crashWin.loadFile(path.join(__dirname, 'ui', 'crash.html'));
  crashWin.on('closed', () => { crashWin = null; });
  crashWin.webContents.once('did-finish-load', () => crashWin.webContents.send('crash-info', { message: String(err?.message || err || 'Unknown error'), log: logger.read().slice(-8000) }));
}

/* ---------- actions the launcher page can ask for ---------- */
function updateSettings(patch = {}) {
  const next = { ...settings };
  if ('language' in patch) next.language = system.LANGS.includes(patch.language) ? patch.language : '';
  if ('speedLimitKB' in patch) { next.speedLimitKB = Math.max(0, Math.min(1024 * 1024, Number(patch.speedLimitKB) || 0)); downloads?.setSpeedLimit(next.speedLimitKB); }
  if ('overlay' in patch) next.overlay = !!patch.overlay;
  if ('overlaySafe' in patch) next.overlaySafe = !!patch.overlaySafe;
  if ('biometricConfirm' in patch) next.biometricConfirm = !!patch.biometricConfirm;
  if ('offline' in patch) next.offline = !!patch.offline;
  if ('welcomeDone' in patch) next.welcomeDone = !!patch.welcomeDone;
  if ('guest' in patch) next.guest = !!patch.guest;
  if ('installDir' in patch) {
    if (patch.installDir === '') next.installDir = '';
    else if (ensureWritableDir(patch.installDir)) next.installDir = patch.installDir;
    else return { errorKey: 'storage.folderFailed' };
  }
  settings = next;
  write('settings.json', settings);
  overlay.applySettings({ enabled: settings.overlay, safeMode: settings.overlaySafe });
  tell();
  return {};
}

const actions = {
  state: () => ({}),
  signIn: async ({ name, password, newPassword }) => {
    try {
      const result = await signIn(name, password, newPassword);
      if (!result.error) { pendingNote = pendingNote || ''; await refresh(); }
      return result;
    } catch { return { error: 'No connection to the server. It can take a minute to wake up; try again.' }; }
  },
  signInBiometric: async () => {
    if (!bioAvail.available) return { error: `No ${biometric.platformName(process.platform)} reader is set up on this computer. Use your password.` };
    const saved = account?.key ? account : read('lastaccount.json', null);
    if (!saved?.key) return { error: 'Sign in with your password once first.' };
    const res = await biometric.verify('Sign in to Oasis');
    if (!res.ok) return { error: res.error || 'Not confirmed. Use your password.' };
    const got = await signIn(saved.name, '', '');
    if (got.error) return got;
    await refresh(); pendingNote = 'Signed in with ' + bioAvail.label + '.';
    return {};
  },
  enableBiometric: async ({ on }) => {
    if (on) {
      if (!bioAvail.available) return { error: `No ${biometric.platformName(process.platform)} reader is set up on this computer.` };
      if (!account) return { error: 'Sign in first.' };
      const res = await biometric.verify('Turn on ' + bioAvail.label + ' for Oasis');
      if (!res.ok) return { error: res.error || 'Not confirmed.' };
    }
    settings.biometricEnabled = !!on; write('settings.json', settings); tell();
    return { said: on ? bioAvail.label + ' is on for sign-in and purchases.' : bioAvail.label + ' is off.' };
  },
  signOut: () => { signOut(); return {}; },
  refresh: async () => { await refresh(); return {}; },
  friend: async ({ name }) => { const r = await authed('/api/oasis/friends/add', { body: { name } }); await refresh(); return r.error ? { error: r.error } : {}; },
  unfriend: async ({ name }) => { const r = await authed('/api/oasis/friends/remove', { body: { name } }); await refresh(); return r.error ? { error: r.error } : {}; },
  search: async ({ q }) => {
    if (String(q || '').trim().length < 2) { found = null; return {}; }
    const r = await authed('/api/oasis/people?q=' + encodeURIComponent(q));
    found = r.people || []; return r.error ? { error: r.error } : {};
  },
  openChat: async ({ name }) => { chatWith = String(name); chat = null; const r = await authed('/api/oasis/messages?with=' + encodeURIComponent(chatWith)); chat = { name: chatWith, messages: r.messages || [] }; return r.error ? { error: r.error } : {}; },
  closeChat: () => { chatWith = ''; chat = null; return {}; },
  send: async ({ text }) => { if (!chatWith) return {}; return authed('/api/oasis/messages', { body: { to: chatWith, text } }); },
  choosePicture: async () => {
    const picked = await dialog.showOpenDialog(win, { title: 'Choose a profile picture', properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
    if (picked.canceled) return {};
    const image = nativeImage.createFromPath(picked.filePaths[0]);
    if (image.isEmpty()) return { error: 'That file could not be read as a picture. Use a JPEG, PNG or WebP.' };
    const { width, height } = image.getSize(), side = Math.min(width, height);
    const small = image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side }).resize({ width: 160, height: 160, quality: 'best' });
    const dataUrl = 'data:image/jpeg;base64,' + small.toJPEG(82).toString('base64');
    const r = await authed('/api/oasis/profile', { body: { avatar: dataUrl } });
    if (r.error) return r;
    profile = r.account; return {};
  },
  removePicture: async () => { const r = await authed('/api/oasis/profile', { body: { avatar: '' } }); if (r.error) return r; profile = r.account; return {}; },
  setProfile: async ({ bio, background, equipped }) => {
    const body = {};
    if (typeof bio === 'string') body.bio = bio;
    if (typeof background === 'string') body.background = background;
    if (equipped && typeof equipped === 'object') body.equipped = equipped;
    const r = await authed('/api/oasis/profile', { body });
    if (r.error) return r;
    profile = r.account; return { said: 'Profile saved.' };
  },
  unlock: async ({ game, item }) => {
    if (profile) { profile.unlocked ||= {}; profile.unlocked[game] ||= []; if (!profile.unlocked[game].includes(item)) profile.unlocked[game].push(item); }
    if (account && online && !settings.offline) await authed('/api/oasis/unlock', { body: { game, item } }).catch(() => {});
    return {};
  },
  // old catalog actions (kept so older added games still work)
  addGame: async ({ game }) => ({ error: 'Adding games to the public list is now done through the Oasis Admin app. You can add an installed game to your own library.' }),
  allowGame: async () => ({}),
  removeGame: async () => ({}),
  // games
  install: ({ id }) => (String(id).startsWith('store-') ? storeInstall(id, {}) : install(id)),
  uninstall: ({ id }) => uninstall(id),
  play: ({ id }) => play(id),
  stop: ({ id }) => stopGame(id),
  browse: ({ id }) => browse(id),
  verify: ({ id }) => verify(id),
  rollback: ({ id }) => rollbackGame(id),
  checkUpdate: () => checkUpdate(),
  takeUpdate: () => takeUpdate(),
  downloadRelease: () => downloadReleaseUpdate(),
  openReleaseFile: () => openReleaseFile(),
  rollbackLauncher: async () => {
    try {
      const okRoll = updates.rollback(app.getPath('userData'));
      if (!okRoll) return { error: 'There is no earlier launcher version saved.' };
      app.relaunch(); app.exit(0); return {};
    } catch (e) { logger.error('rollback launcher', e); return { error: 'The launcher could not roll back. Try again.' }; }
  },
  dismissWhatsNew: () => { settings.lastVersion = VERSION; write('settings.json', settings); tell(); return {}; },
  updateSettings: patch => updateSettings(patch),
  testServer: ({ address }) => testServerAddress(address),
  setServer: ({ address }) => setServerAddress(address),
  // store
  storeAdd: async ({ id, password }) => {
    const gate = await confirmGate({ password }); if (gate) return typeof gate === 'string' ? { error: gate } : gate;
    const r = await storeAdd(id); if (!r.error) pendingNote = 'Added to your library.'; return r;
  },
  storeInstall: (details) => storeInstall(details.id, details),
  storeOpenInstaller: ({ id }) => storeOpenInstaller(id),
  storeRefresh: () => ({}),
  downloadPause: ({ id }) => { downloads.pause(id); return {}; },
  downloadResume: ({ id }) => { downloads.resume(id); return {}; },
  downloadPauseAll: () => { downloads.pauseAll(); return {}; },
  downloadResumeAll: () => { downloads.resumeAll(); return {}; },
  downloadCancel: ({ id }) => { downloads.cancel(id); if (storeLib[id] && ['downloading', 'queued', 'paused'].includes(storeLib[id].state)) { storeLib[id].state = 'added'; write('storelib.json', storeLib); } return {}; },
  downloadRemove: ({ id, gameId }) => { downloads.remove(id); if (gameId && storeLib[gameId] && storeLib[gameId].state === 'error') { storeLib[gameId].state = 'added'; write('storelib.json', storeLib); } return {}; },
  downloadsClear: () => { downloads.clearFinished(); return {}; },
  // storage and updates
  storage: async () => {
    const list = [];
    let total = 0;
    for (const g of allGames()) {
      if (g.kind === 'external' || g.kind === 'upcoming') continue;
      const sl = storeLib[g.id];
      const installed = g.kind === 'store' ? !!(sl && sl.run) : !!library[g.id];
      if (!installed) continue;
      const folder = gameFolder(g.id);
      let bytes = null, note = '';
      if (sl && sl.run && sl.run.type === 'flatpak') note = 'flatpak';
      else if (sl && sl.run && sl.run.type === 'app' && !fs.existsSync(folder)) note = 'app';
      else if (fs.existsSync(folder)) { bytes = await dirSize(folder); total += bytes; }
      else note = 'missing';
      list.push({ id: g.id, name: g.name, kind: g.kind, bytes, note, folder: note ? '' : folder });
    }
    list.sort((a, b) => (b.bytes == null ? -1 : b.bytes) - (a.bytes == null ? -1 : a.bytes) || String(a.name).localeCompare(String(b.name)));
    return { total, games: list, folder: installBase(), defaultFolder: defaultGamesDir(), custom: installBase() !== defaultGamesDir() };
  },
  updatesList: async () => {
    const out = [];
    for (const g of allGames()) {
      try {
        if (g.kind === 'web' && g.url && library[g.id]) {
          const prev = read(siteRecord(g.id), null);
          const have = prev && prev.version ? String(prev.version) : '';
          if (!have) continue;
          const reply = await net.fetch(new URL('site-manifest.json', g.url).href, { cache: 'no-store' });
          if (!reply.ok) continue;
          const manifest = await reply.json();
          const latest = manifest && typeof manifest.version === 'string' ? manifest.version : '';
          if (latest && updates.newer(latest, have)) out.push({ id: g.id, name: g.name, kind: g.kind, have, latest });
        } else if (g.kind === 'store') {
          const sl = storeLib[g.id];
          if (!sl || sl.state !== 'installed' || (sl.run && sl.run.type === 'flatpak')) continue;
          const d = g.downloads && g.downloads[games.SYSTEM];
          if (!d || d.status !== 'verified' || !sl.label || !d.label) continue;
          if (sl.label !== d.label) out.push({ id: g.id, name: g.name, kind: 'store', have: sl.label, latest: d.label });
        }
      } catch { /* no connection or no manifest: not listed */ }
    }
    return { games: out };
  },
  chooseInstallDir: async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose an install folder', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return {};
    const dir = r.filePaths[0];
    if (!ensureWritableDir(dir)) return { errorKey: 'storage.folderFailed' };
    settings.installDir = dir; write('settings.json', settings); tell();
    return { dir };
  },
  // community
  getReviews: async ({ game }) => { const r = await api('/api/oasis/games/' + encodeURIComponent(game) + '/reviews'); return r.status === 200 ? r.data : { error: uiText('error.reviewsLoad'), reviews: [], score: 0, count: 0 }; },
  postReview: async ({ game, stars, text }) => { const r = await authed('/api/oasis/games/' + encodeURIComponent(game) + '/reviews', { body: { stars, text } }); return r.ok === false ? r : (r.error ? r : r); },
  helpfulReview: async ({ id }) => authed('/api/oasis/reviews/' + encodeURIComponent(id) + '/helpful', { body: {} }),
  deleteReview: async ({ id }) => authed('/api/oasis/reviews/' + encodeURIComponent(id), { method: 'DELETE', body: {} }),
  reportReview: async ({ id, reason }) => authed('/api/oasis/reviews/' + encodeURIComponent(id) + '/report', { body: { reason } }),
  hideReview: async ({ id, game }) => authed('/api/oasis/reviews/' + encodeURIComponent(id) + '/hide', { body: {} }),
  getPosts: async ({ game }) => { const r = await api('/api/oasis/games/' + encodeURIComponent(game) + '/posts'); return r.status === 200 ? r.data : { error: uiText('error.postsLoad'), posts: [] }; },
  postPost: async ({ game, text, parent }) => authed('/api/oasis/games/' + encodeURIComponent(game) + '/posts', { body: { text, parent } }),
  reportPost: async ({ id, reason }) => authed('/api/oasis/posts/' + encodeURIComponent(id) + '/report', { body: { reason } }),
  hidePost: async ({ id }) => authed('/api/oasis/posts/' + encodeURIComponent(id) + '/hide', { body: {} }),
  // library scan
  scan: () => scanInstalled(),
  addFound: ({ ids }) => addFound(ids),
  pickExternal: () => pickExternalFile(),
  addExternal: (details) => addExternalManually(details),
  // overlay
  overlay: () => overlay.toggle(),
  // errors from the page
  reportError: ({ message, stack }) => {
    logger.error('page error: ' + message + ' ' + (stack ? '\n' + String(stack).slice(0, 2000) : ''));
    return { log: logger.read().slice(-6000) };
  },
  log: () => ({ log: logger.read().slice(-6000) }),
};

let update = { version: '', busy: false };

/* ---------- IPC ---------- */
const page = pathToFileURL(path.join(__dirname, 'ui', 'index.html')).href;
ipcMain.handle('do', async (event, what, details) => {
  if (event.senderFrame.url !== page || !Object.hasOwn(actions, what)) return null;
  try {
    const result = await actions[what](details || {});
    return { ...state(), ...(result || {}) };
  } catch (e) {
    logger.error('action ' + what, e);
    return { ...state(), error: 'Something went wrong. Try again.' };
  }
});
ipcMain.handle('copy-text', (event, text) => { if (event.senderFrame.url === page || event.senderFrame.url.endsWith('/crash.html')) { clipboard.writeText(String(text || '')); return true; } return false; });
ipcMain.handle('i18n', async (event, code) => {
  if (event.senderFrame.url !== page) return null;
  const safe = system.LANGS.includes(code) ? code : 'en';
  const dir = path.join(__dirname, 'ui', 'i18n');
  try { return JSON.parse(fs.readFileSync(path.join(dir, safe + '.json'), 'utf8')); }
  catch { try { return JSON.parse(fs.readFileSync(path.join(dir, 'en.json'), 'utf8')); } catch { return {}; } }
});

/* ---------- the launcher window ---------- */
function openLauncher() {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 940, minHeight: 620, title: config.NAME, backgroundColor: '#0b0907', autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('render-process-gone', (event, details) => { crashReport('The Oasis window stopped (' + details.reason + ').'); });
  win.loadURL(page);
  win.webContents.once('did-finish-load', () => {
    updates.started(app.getPath('userData'));
    tell();
  });
  win.on('closed', () => { win = null; });
}

process.on('uncaughtException', err => { try { showCrashWindow(err); } catch { /* show window failed */ } });
process.on('unhandledRejection', err => { logger.error('unhandled rejection', err); });

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } else openLauncher(); });
  app.whenReady().then(async () => {
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    if (config.DATA_ENV) app.setPath('userData', config.DATA_ENV);
    logger.info(`${config.NAME} ${VERSION} starting on ${process.platform} ${process.arch}`);
    if (!config.DATA_ENV) { try { config.migrate(app, logger.info); } catch (e) { logger.error('migrate', e); } }
    account = read('account.json', null);
    library = read('library.json', {});
    storeLib = read('storelib.json', {});
    external = read('external.json', []);
    settings = { ...settings, ...read('settings.json', {}) };
    { const savedServer = normalizeServerAddress(settings.server); if (savedServer) server = savedServer; }
    legacyCatalog = read('catalog.json', null);
    pending = read('played.json', {});
    launches = read('launches.json', {});
    days = read('days.json', {});
    Object.assign(lastPlayed, read('lastplayed.json', {}));
    hook = achievementHook.createHook({
      load: () => read('achievements.json', {}),
      save: data => write('achievements.json', data),
      hasGame: id => !!find(id),
      log: msg => logger.error(msg),
    });
    await hook.start();
    downloads = new Downloads({ dir: pendingDir(), listFile: file('downloads.json'), fetchImpl: (address, options) => net.fetch(address, options), speedLimitKB: settings.speedLimitKB });
    downloads.on('change', () => tell());
    downloads.on('done', job => { handleDownloadDone(job).catch(e => logger.error('download done', e)); });
    // custom protocol: store art and licence files
    protocol.handle('store', storeAsset);
    // restore interrupted jobs as paused so the player chooses when to resume
    for (const j of downloads.list()) if (j.state === 'queued') downloads.pause(j.id);
    bioAvail = await biometric.availability();
    keyLayout = await system.keyboardLayout();
    overlay.applySettings({ enabled: settings.overlay, safeMode: settings.overlaySafe });
    overlay.wire({
      state: () => ({ account: account ? { name: account.name, face: faceOf() } : null, people: friendsCache.map(p => ({ name: p.name, avatar: p.avatar || '', online: p.online })) }),
      friends: async () => { await refresh(); return { people: friendsCache.map(p => ({ name: p.name, avatar: p.avatar || '', online: p.online })) }; },
      chat: async ({ name }) => { const r = await authed('/api/oasis/messages?with=' + encodeURIComponent(name)); return { messages: r.messages || [], error: r.error }; },
      sendMessage: async ({ name, text }) => authed('/api/oasis/messages', { body: { to: name, text } }),
      noteLoad: () => ({ text: notes().text || '' }),
      noteSave: ({ text }) => { write('notes.json', { text: String(text || '').slice(0, 20000) }); return { saved: true }; },
      achievements: () => ({ playtime: Object.fromEntries(allGames().map(g => [g.id, played(g.id)])), unlocked: profile?.unlocked || {} }),
    }, () => state());
    openLauncher();
    if (account) refresh().then(tell);
    setInterval(() => { if (account && !settings.offline) refresh().then(tell).catch(() => {}); }, 8000);
    setInterval(clock, 5000);
    setInterval(async () => {
      if (!chatWith || !win || settings.offline) return;
      const m = await authed('/api/oasis/messages?with=' + encodeURIComponent(chatWith));
      if (m.messages) { chat = { name: chatWith, messages: m.messages }; tell(); }
    }, 4000);
    setInterval(async () => { if (online && account && !settings.offline && Object.values(pending[me()] || {}).some(v => v >= 1)) await flushPlaytime(); }, 15000);
    checkUpdate();
    app.on('activate', () => { if (!win) openLauncher(); });
  });
  app.on('before-quit', () => { clock(); try { write('lastplayed.json', lastPlayed); } catch { /* ignore */ } });
  app.on('window-all-closed', () => app.quit());
}
