'use strict';
/* Oasis by Caravan Games: the launcher page. Everything people type is set as text, never as HTML. */
const $ = id => document.getElementById(id);
const bridge = window.oasis || window.caravan;
const LANGS = ['en', 'pt', 'ar', 'he', 'es', 'ru', 'zh', 'ja', 'it', 'mc', 'de'];
const LANG_NAMES = { en: 'English', pt: 'Português', ar: 'العربية', he: 'עברית', es: 'Español', ru: 'Русский', zh: '中文', ja: '日本語', it: 'Italiano', mc: 'Monégasque (best effort)', de: 'Deutsch' };
const RTL = new Set(['ar', 'he']);
let state = null, STR = {}, EN = {}, LANG = 'en', note = '', shownNote = '', noteKind = '';
let bigMode = false, typingTimer = 0, whatsShownKey = '', gamepadEdge = {}, padPrev = [];
const COL = window.OasisCollections;
const smartDefaults = COL.DEFAULTS;

const UNLOCKS = {
  jerusalem: [
    { id: 'pilgrim', type: 'avatar', label: 'Pilgrim', minutes: 10, cls: 'bg-parchment' },
    { id: 'knight', type: 'avatar', label: 'Knight of the Holy Sepulchre', minutes: 60, cls: 'bg-knight' },
    { id: 'dome', type: 'background', label: 'Dome at Dusk', minutes: 300, cls: 'bg-dome' },
  ],
  'age-of-sail': [
    { id: 'deckhand', type: 'avatar', label: 'Deckhand', minutes: 5, cls: 'bg-nightsea' },
    { id: 'captain', type: 'avatar', label: 'Captain', minutes: 60, cls: 'bg-tallship' },
    { id: 'tallship', type: 'background', label: 'Tall Ship at Sunset', minutes: 180, cls: 'bg-tallship' },
  ],
  _default: [
    { id: 'explorer', type: 'avatar', label: 'Explorer', minutes: 30, cls: 'bg-desert' },
    { id: 'veteran', type: 'avatar', label: 'Veteran', minutes: 180, cls: 'bg-knight' },
    { id: 'horizon', type: 'background', label: 'Golden Horizon', minutes: 600, cls: 'bg-horizon' },
  ],
};
const rooted = new Set();

/* ---------- tiny DOM helpers ---------- */
function h(tag, props, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'value') n.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = !!v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(6)) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return n;
}
const icon = name => h('span', { class: 'ic', html: `<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${name}"></use></svg>` });
function emptyState(art, text, action) {
  return h('div', { class: 'empty' },
    h('img', { class: 'empty-art', src: 'art/' + art + '.svg', alt: '' }),
    h('p', { class: 'empty-text' }, text),
    action || null);
}
function t(key, vars) {
  let s = STR[key] ?? EN[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(new RegExp('\\{' + k + '\\}', 'g'), v);
  return s;
}
function genericError() { return STR['error.generic'] ?? EN['error.generic'] ?? 'Something went wrong. Try again.'; }
function retryLabel() { return STR['error.retry'] ?? EN['error.retry'] ?? 'Try again'; }
function lang() { return state?.settings?.language || pickLang(state?.settings?.systemLanguage || 'en'); }
function pickLang(sys) { return LANGS.includes(sys) ? sys : 'en'; }
function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }
function fmtBytes(n) { n = Number(n) || 0; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(0) + ' KB'; if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB'; return (n / 1073741824).toFixed(2) + ' GB'; }
function fmtTime(sec) { sec = Math.floor(Number(sec) || 0); if (!sec) return ''; if (sec < 60) return t('time.seconds', { n: sec }); if (sec < 3600) return t('time.minutes', { n: Math.floor(sec / 60) }); return t('time.hours', { n: (sec / 3600).toFixed(1) }); }
function fmtDate(ts) { if (!ts) return ''; try { return new Date(ts * 1000).toLocaleDateString(LANG === 'en' ? undefined : LANG, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return new Date(ts * 1000).toLocaleDateString(); } }
function stars(n) { return '★'.repeat(Math.max(0, Math.min(5, Math.round(n)))) + '☆'.repeat(Math.max(0, 5 - Math.round(n))); }
function avatar(name, face, cls) {
  const node = h('span', { class: 'avatar ' + (cls || '') }, face ? h('img', { src: face, alt: '' }) : String(name || '?').slice(0, 1).toUpperCase());
  return node;
}

/* ---------- i18n ---------- */
async function loadStrings(code) {
  if (!window.oasis?.i18n) { if (!Object.keys(EN).length) { try { EN = await (await fetch('i18n/en.json')).json(); } catch { EN = {}; } } STR = EN; return; }
  if (!Object.keys(EN).length) EN = (await window.oasis.i18n('en')) || {};
  STR = code === 'en' ? EN : ((await window.oasis.i18n(code)) || {});
  LANG = code;
  document.documentElement.lang = code;
  document.documentElement.dir = RTL.has(code) ? 'rtl' : 'ltr';
}
function applyStatic() {
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  if (typeof releaseNotesOpen !== 'undefined') syncWhatsHeader();
  document.title = t('app.name');
  const qk = $('quickKbd'); if (qk) qk.textContent = state?.platform === 'darwin' ? '⌘K' : 'Ctrl K';
}

/* ---------- actions ---------- */
async function act(what, details = {}) {
  note = '';
  let next;
  try { next = await bridge.do(what, details); }
  catch { next = { ...(state || {}), error: genericError() }; }
  if (next && next.needPassword) {
    const pwd = await promptAsk({ title: t('purchase.title'), text: t('purchase.text'), password: true });
    if (pwd == null) return next;
    try { next = await bridge.do(what, { ...details, password: pwd }); }
    catch { next = { ...(state || {}), error: genericError() }; }
  }
  if (!next) { next = { ...(state || {}), error: genericError() }; }
  state = next;
  note = next.error || next.said || '';
  noteKind = next.error ? 'error' : '';
  shownNote = note;
  draw(true);
  return next;
}
function showToast(text, kind) {
  note = text; shownNote = text; noteKind = kind || '';
  drawNote();
}

/* ---------- prompt dialog ---------- */
let promptResolve = null;
function promptAsk({ title, text, value = '', password = false }) {
  return new Promise(resolve => {
    promptResolve = resolve;
    $('promptTitle').textContent = title || '';
    $('promptText').textContent = text || '';
    const input = $('promptInput');
    input.type = password ? 'password' : 'text';
    input.value = value;
    $('prompt').showModal();
    setTimeout(() => input.focus(), 30);
  });
}
function closePrompt(value) { if ($('prompt').open) $('prompt').close(); const r = promptResolve; promptResolve = null; if (r) r(value); }
$('promptOk').onclick = () => closePrompt($('promptInput').value);
$('promptCancel').onclick = () => closePrompt(null);
$('prompt').addEventListener('cancel', e => { e.preventDefault(); closePrompt(null); });
$('promptInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); closePrompt($('promptInput').value); } });

/* ---------- sign-in door ---------- */
function fillLangSelect(sel) {
  sel.replaceChildren(h('option', { value: '' }, t('lang.system')), ...LANGS.map(c => h('option', { value: c }, LANG_NAMES[c])));
  sel.value = state.settings.language || '';
}
function drawDoor() {
  const inApp = !!state.account || !!state.settings.guest;
  $('door').hidden = inApp;
  $('shell').hidden = !inApp;
  if (inApp) return;
  fillLangSelect($('doorLang'));
  const bio = $('bioSignIn');
  const b = state.biometric || {};
  bio.hidden = !(b.available && b.enabled && b.remember);
  bio.textContent = t('sign.bio', { label: b.label || 'biometrics', name: b.remember || '' });
  if (note && $('doorNote').textContent !== note) $('doorNote').textContent = note;
}
$('signForm').onsubmit = async e => {
  e.preventDefault();
  $('signButton').disabled = true;
  $('doorNote').textContent = t('sign.working');
  const next = await act('signIn', { name: $('name').value, password: $('password').value, newPassword: $('fresh').value });
  $('signButton').disabled = false;
  if (!next) $('doorNote').textContent = genericError();
  else if (next.error) $('doorNote').textContent = next.error;
  if (next?.upgrade) { $('freshRow').hidden = false; $('fresh').focus(); }
  else if (next && !next.error && !next.account) { $('password').value = ''; $('fresh').value = ''; $('freshRow').hidden = true; }
  if (next?.account) draw(true);
};
$('bioSignIn').onclick = async () => { const next = await act('signInBiometric'); if (next?.error) $('doorNote').textContent = next.error; };
$('doorLang').onchange = async () => { await act('updateSettings', { language: $('doorLang').value }); await applyLanguage(); };
$('doorServer').onclick = () => { $('serverDialogBody').replaceChildren(connectionPanel()); $('serverDialog').showModal(); };
$('serverDialogClose').onclick = () => $('serverDialog').close();
$('serverDialog').addEventListener('close', () => $('serverDialogBody').replaceChildren());

/* ---------- shell ---------- */
const NAV = [
  ['home', 'i-home', 'nav.home'], ['store', 'i-store', 'nav.store'], ['library', 'i-library', 'nav.library'], ['downloads', 'i-download', 'nav.downloads'],
  ['updates', 'i-update', 'nav.updates'], ['storage', 'i-drive', 'nav.storage'],
  ['friends', 'i-friends', 'nav.friends'], ['profile', 'i-user', 'nav.profile'], ['-'], ['settings', 'i-settings', 'nav.settings'], ['big', 'i-tv', 'nav.big'],
];
function drawNav() {
  const nav = $('nav');
  nav.replaceChildren(...NAV.map(([id, ic, key]) => {
    if (id === '-') return h('div', { class: 'navsep' });
    const on = id === 'big' ? bigMode : ui.view === id || (id === 'store' && ui.view === 'storeDetail') || (id === 'library' && ui.view === 'game');
    return h('button', { class: 'navbtn focusable' + (on ? ' on' : ''), type: 'button', onclick: () => navTo(id) }, icon(ic), h('span', null, t(key)));
  }));
}
function navTo(id) {
  if (id === 'big') { toggleBig(); return; }
  if (id === 'storage') { ui.storage = null; ui.storageBusy = false; ui.storageError = false; }
  if (id === 'updates') { ui.updates = null; ui.updatesBusy = false; ui.updatesError = false; }
  ui.view = id; ui.storeTab = 'about'; ui.reviews = null; ui.posts = null; note = ''; noteKind = '';
  if (bigMode && !['home', 'store', 'library', 'downloads'].includes(id)) { /* big mode shows these views the same way */ }
  draw(true);
  $('view').scrollTop = 0;
  setTimeout(() => focusFirst(), 40);
}
function drawShell() {
  const s = state;
  if (!s || (!s.account && !s.settings.guest)) return;
  const onlineTxt = s.offlineMode ? t('status.offlineMode') : s.online ? t('status.online') : t('status.offline');
  $('connection').textContent = onlineTxt;
  $('connection').className = s.offlineMode ? 'off' : s.online ? 'on' : 'off';
  $('version').textContent = t('settings.version', { v: s.version });
  const who = s.account ? s.account.name + (s.account.owner ? ' · ' + t('profile.owner') : '') : t('guest.name');
  $('me').replaceChildren(avatar(s.account?.name || 'G', s.account?.face || ''), h('span', null, who));
  drawNav();
  const qb = $('quickSearch'); if (qb) qb.classList.toggle('on', ui.view === 'search');
  if (bigMode) ensureBigBars();
}

/* ---------- views ---------- */
const ui = { view: 'home', gameId: null, storeId: null, storeTab: 'about', storeQuery: '', storeTag: '', storeRow: '', shopIndex: 0, searchQuery: '', libFilter: 'all', libSort: 'name', libView: 'grid', libShown: 48, scores: {}, reviews: null, posts: null, replyTo: null, stars: 5, reviewText: '', reviewEditing: false, scanningNote: '', andMore: false, storage: null, storageBusy: false, storageError: false, updates: null, updatesBusy: false, updatesError: false };
try { const lv = localStorage.getItem('oasis.libView'); if (lv === 'list' || lv === 'grid') ui.libView = lv; } catch { /* default grid */ }
let shopTimer = 0;

function draw(force) {
  if (!state) return;
  const langCode = lang();
  if (langCode !== LANG) {
    loadStrings(langCode).then(() => { applyStatic(); drawNav(); draw(true); });
    return;
  }
  drawDoor();
  if (!state.account && !state.settings.guest) { applyStatic(); if ($('doorServer')) $('doorServer').title = state.server?.address || ''; if (note) $('doorNote').textContent = note; return; }
  const active = document.activeElement;
  const typing = active && $('view').contains(active) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName);
  const inServerPanel = active && active.closest && active.closest('.serverpanel');
  if ((typing || inServerPanel) && !force) { drawShell(); drawNote(); updateDownloadBars(); return; }
  const viewFocus = () => [...document.querySelectorAll('#view .focusable')].filter(el => !el.disabled && el.offsetParent !== null);
  const focusIdx = active && $('view').contains(active) ? viewFocus().indexOf(active) : -1;
  drawShell();
  applyStatic();
  const scroller = $('view');
  const top = scroller.scrollTop;
  renderView();
  if (!force) scroller.scrollTop = top;
  if (focusIdx >= 0) { const f = viewFocus(); if (f[focusIdx]) f[focusIdx].focus({ preventScroll: true }); }
  drawNote();
  drawChat();
  maybeWhatsNew();
}
function drawNote() {
  const el = $('note');
  const text = note || shownNote;
  if (!text) { el.className = ''; el.replaceChildren(); el.dataset.text = ''; return; }
  if (el.dataset.text !== text || el.dataset.kind !== (noteKind || '')) {
    el.dataset.text = text; el.dataset.kind = noteKind || '';
    el.className = 'show' + (noteKind === 'error' ? ' err' : '');
    el.replaceChildren(icon(noteKind === 'error' ? 'x' : 'check'), h('span', null, text));
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => { shownNote = ''; note = ''; noteKind = ''; el.className = ''; el.replaceChildren(); el.dataset.text = ''; }, 5200);
  }
}
let lastViewKey = '';
function renderView() {
  const v = $('view');
  let node;
  try {
    if (ui.view === 'home') node = viewHome();
    else if (ui.view === 'store') node = viewStore();
    else if (ui.view === 'storeDetail') node = viewStoreDetail();
    else if (ui.view === 'library') node = viewLibrary();
    else if (ui.view === 'game') node = viewGame();
    else if (ui.view === 'downloads') node = viewDownloads();
    else if (ui.view === 'updates') node = viewUpdates();
    else if (ui.view === 'storage') node = viewStorage();
    else if (ui.view === 'friends') node = viewFriends();
    else if (ui.view === 'profile') node = viewProfile();
    else if (ui.view === 'settings') node = viewSettings();
    else if (ui.view === 'search') node = viewSearch();
    else node = viewHome();
  } catch (e) {
    try { bridge.do('reportError', { message: String((e && e.message) || e), stack: (e && e.stack) || '' }); } catch { /* ignore */ }
    node = h('div', { class: 'empty' },
      h('p', { class: 'empty-text' }, genericError()),
      h('button', { class: 'main focusable', type: 'button', onclick: () => { lastViewKey = ''; draw(true); } }, retryLabel()));
  }
  const viewKey = [ui.view, ui.gameId || '', ui.storeId || '', ui.storeTab || ''].join('|');
  if (viewKey !== lastViewKey) { node.classList.add('enter'); lastViewKey = viewKey; }
  v.replaceChildren(node);
  updateDownloadBars();
  if (ui.view === 'storage' && !ui.storage && !ui.storageBusy) loadStorage();
  if (ui.view === 'updates' && !ui.updates && !ui.updatesBusy) loadUpdates();
  clearTimeout(shopTimer); shopTimer = 0;
  if (ui.view === 'store' && !ui.storeRow && !ui.storeQuery && !ui.storeTag && featuredStore().length > 1) {
    shopTimer = setTimeout(() => { if (ui.view === 'store' && !ui.storeRow) { ui.shopIndex = (ui.shopIndex + 1) % featuredStore().length; draw(); } }, 8000);
  }
}

/* ---------- home ---------- */
function flagshipCard(g, extra) {
  return h('button', { class: 'flagship-card focusable ' + (extra || ''), type: 'button', onclick: () => openGame(g.id), 'aria-label': g.name },
    h('img', { src: g.banner || g.art, alt: '' }),
    h('span', { class: 'over' },
      h('span', { class: 'badge brass' }, g.kind === 'upcoming' ? t('game.inDevelopment') : 'Caravan Games'),
      h('h2', null, g.name),
      h('p', null, g.blurb),
      h('span', { class: 'row' }, h('span', { class: 'badge ' + (g.kind === 'upcoming' ? 'warn' : 'good') }, g.kind === 'upcoming' ? t('game.follow') : g.installed ? t('status.installed') : t('status.free')), g.kind !== 'upcoming' ? h('span', { class: 'small' }, t('home.open')) : null),
    ));
}
function openLibraryView(filter) {
  ui.view = 'library'; ui.libFilter = filter || 'all'; ui.libShown = 48; draw(true); $('view').scrollTop = 0; setTimeout(() => focusFirst(), 40);
}
function viewHome() {
  const wrap = h('div');
  const flags = state.games.filter(g => g.flagship);
  if (flags.length) {
    const hero = h('section', { class: 'home-hero' }, flagshipCard(flags[0], 'hero-main'));
    if (flags[1]) hero.append(h('div', { class: 'home-aside' }, flagshipCard(flags[1], 'hero-side')));
    wrap.append(hero);
  }
  const installed = state.games.filter(g => g.installed && !g.flagship && ['store', 'external', 'program', 'web'].includes(g.kind)).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || (b.seconds || 0) - (a.seconds || 0) || String(a.name).localeCompare(String(b.name)));
  if (installed.length) wrap.append(h('section', { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', null, t('home.yourGames')), h('button', { class: 'text', onclick: () => openLibraryView('all') }, t('home.allLibrary'))),
    h('div', { class: 'rail' }, installed.slice(0, 5).map(gameTile))));
  else wrap.append(h('section', { class: 'section' }, h('div', { class: 'panel startpanel' },
    h('div', { class: 'grow' }, h('h3', null, t('home.startTitle')), h('p', { class: 'small' }, t('home.startHint'))),
    h('div', { class: 'row' },
      h('button', { class: 'main focusable', type: 'button', disabled: state.scanning, onclick: () => act('scan') }, icon('scan'), state.scanning ? t('library.scanning') : t('home.scanNow')),
      h('button', { class: 'focusable', type: 'button', onclick: () => { ui.view = 'store'; draw(true); } }, icon('store'), t('home.seeStore'))))));
  const recent = state.games.filter(g => (g.seconds > 0 || g.open) && !g.flagship).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || b.seconds - a.seconds).slice(0, 4);
  if (recent.length) wrap.append(h('section', { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', null, t('home.jumpBack')), h('button', { class: 'text', onclick: () => openLibraryView('all') }, t('home.allLibrary'))),
    h('div', { class: 'rail' }, recent.map(gameTile))));
  const views = COL.savedViews(state.games, smartList());
  if (views.length) wrap.append(h('section', { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', null, t('home.savedViews')), h('button', { class: 'text', onclick: () => openLibraryView('all') }, t('home.allLibrary'))),
    h('div', { class: 'views' }, views.slice(0, 6).map(v => h('button', { class: 'viewcard focusable', type: 'button', onclick: () => openLibraryView(v.key) },
      h('b', null, v.nameKey ? t(v.nameKey) : v.name),
      h('span', { class: 'viewcount' }, String(v.count)),
      h('span', { class: 'small' }, t('home.openView')))))));
  const latest = (state.changelog || [])[0];
  if (latest) wrap.append(h('section', { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', null, t('home.whatsNew'))),
    h('div', { class: 'panel whatsnew' },
      h('div', { class: 'row' }, h('span', { class: 'badge brass' }, t('settings.version', { v: latest.version })), h('span', { class: 'small' }, latest.date || '')),
      h('h3', null, latest.title || ''),
      h('ul', null, (latest.changes || []).slice(0, 4).map(c => h('li', null, c))))));
  const picks = state.store.filter((_, i) => i % 5 === 0).slice(0, 4);
  const storePicks = picks.length >= 4 ? picks : state.store.slice(0, 4);
  if (storePicks.length) wrap.append(h('section', { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', null, t('home.storeTitle')), h('button', { class: 'text', onclick: () => { ui.view = 'store'; ui.storeRow = ''; draw(true); } }, t('home.seeStore'))),
    h('div', { class: 'picks' }, storePicks.map(g => storeTile(g, true)))));
  return wrap;
}

/* ---------- tiles ---------- */
function statusText(g) {
  if (g.kind === 'upcoming') return t('game.inDevelopment');
  if (g.busy) return g.busy;
  if (g.open) return t('status.running');
  if (g.kind === 'external') return t('status.fromSource', { source: t('source.' + (g.source || 'standalone')) });
  if (g.installed) return t('status.installed');
  if (g.added) return t('status.added');
  return '';
}
function tileArt(g, wide) {
  const art = h('div', { class: 'art' });
  const cover = g.cover || (g.kind === 'store' ? g.art : '');
  if (wide) {
    art.append(h('img', { class: 'cover', src: g.banner || cover || g.art || 'art/other.svg', alt: '', loading: 'lazy', decoding: 'async' }));
    return art;
  }
  art.classList.add('portrait');
  if (g.kind === 'external' && g.externalArt) art.append(h('img', { class: 'cover', src: g.externalArt, alt: '', loading: 'lazy', onerror: e => { e.target.remove(); art.append(h('img', { class: 'icon', src: g.art || 'art/other.svg', alt: '' })); } }));
  else if (cover) art.append(h('img', { class: 'cover', src: cover, alt: '', loading: 'lazy', decoding: 'async' }));
  else if (g.kind === 'store' || g.kind === 'external') art.append(h('img', { class: 'icon', src: g.art || g.icon || 'art/other.svg', alt: '', loading: 'lazy' }));
  else art.append(h('img', { class: 'cover', src: g.art || 'art/other.svg', alt: '', loading: 'lazy' }));
  return art;
}
function tilePrimary(g, canPlay) {
  if (g.kind === 'upcoming') return h('span', { class: 'badge warn' }, t('game.inDevelopment'));
  return h('button', { class: 'sm ' + (canPlay || g.added ? 'main' : ''), type: 'button', disabled: !!g.busy && !g.open, onclick: e => { e.stopPropagation(); g.open ? act('stop', { id: g.id }) : act('play', { id: g.id }); } }, g.open ? t('game.stop') : canPlay || g.downloadState === 'needsInstaller' ? t('game.play') : t('game.install'));
}
function gameTile(g) {
  const canPlay = g.kind !== 'upcoming' && (g.installed || g.kind === 'web');
  return h('article', { class: 'tile focusable' + (g.cover ? ' cover' : ''), tabindex: '0', role: 'button', 'aria-label': g.name, onclick: e => { if (!e.target.closest('button')) openGame(g.id); }, onkeydown: e => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openGame(g.id); } } },
    tileArt(g),
    h('div', { class: 'body' },
      h('b', null, g.name),
      h('span', { class: 'sub' }, statusText(g) || g.developer || g.studio || ''),
      h('div', { class: 'foot' },
        h('span', { class: 'small' }, g.seconds ? fmtTime(g.seconds) : (g.tags && g.tags[0]) || ''),
        tilePrimary(g, canPlay))));
}
function platMark(os, ok) {
  const letter = { mac: 'M', win: 'W', linux: 'L' }[os];
  const name = { mac: 'macOS', win: 'Windows', linux: 'Linux' }[os];
  return h('span', { class: 'plat' + (ok ? ' on' : ''), title: name, 'aria-label': name }, letter);
}
function storePlatforms(g) {
  const d = g.downloads || {};
  const ok = s => s === 'verified' || s === 'flatpak';
  return h('span', { class: 'plats' }, platMark('mac', ok(d.mac?.status)), platMark('win', ok(d.win?.status)), platMark('linux', ok(d.linux?.status)));
}
function storeTile(g, wide) {
  const note = g.inLibrary ? (g.run ? t('status.installed') : t('status.added')) : (g.downloadAvailable === false ? t('store.pendingBuild') : '');
  return h('article', { class: 'tile focusable ' + (wide ? 'wide' : 'cover'), tabindex: '0', role: 'button', 'aria-label': g.name, onclick: () => openStore(g.id), onkeydown: e => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStore(g.id); } } },
    tileArt(g, wide),
    h('div', { class: 'body' },
      h('b', null, g.name),
      h('span', { class: 'sub' }, g.developer),
      h('span', { class: 'desc', dir: 'auto' }, g.shortDescription),
      h('div', { class: 'foot' },
        storePlatforms(g),
        h('span', { class: 'foot-end' }, note ? h('span', { class: 'small foot-note' }, note) : null, h('span', { class: 'badge brass' }, t('store.free'))))));
}

/* ---------- store ---------- */
function storeTags() {
  const count = {};
  for (const g of state.store) for (const tag of g.tags || []) count[tag] = (count[tag] || 0) + 1;
  return Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 14).map(x => x[0]);
}
function filteredStore() {
  const q = norm(ui.storeQuery);
  return state.store.filter(g => {
    const okTag = !ui.storeTag || (g.tags || []).includes(ui.storeTag);
    const okQ = !q || norm([g.name, g.developer, g.authors, g.shortDescription, g.description, (g.tags || []).join(' ')].join(' ')).includes(q);
    return okTag && okQ;
  });
}
function storeGrid() {
  const list = filteredStore();
  return list.length ? h('div', { class: 'grid' }, list.map(storeTile))
    : emptyState('empty-search', t('store.none'), h('button', { class: 'sm focusable', type: 'button', onclick: () => { ui.storeQuery = ''; ui.storeTag = ''; draw(true); } }, t('store.all')));
}
function updateStoreGrid() {
  const list = filteredStore();
  const grid = $('storeGrid'); if (grid) grid.replaceChildren(storeGrid());
  const c = $('storeCount'); if (c) c.textContent = list.length + ' / ' + state.store.length;
}
/* Shopfront rows: each row is a tag group with its own palette of games. */
const STORE_ROWS = [
  { id: 'free', nameKey: 'store.row.free', match: () => true },
  { id: 'racing', nameKey: 'store.row.racing', tags: ['Racing', 'Kart racer', 'Motorsport'] },
  { id: 'strategy', nameKey: 'store.row.strategy', tags: ['Strategy', 'Real-time strategy', 'Turn-based strategy', 'RTS', 'Turn-Based Strategy', '4X', 'City Builder', 'Tycoon', 'Artillery', 'Transport'] },
  { id: 'space', nameKey: 'store.row.space', tags: ['Space', 'Space Sim', 'Sci-Fi'] },
  { id: 'flying', nameKey: 'store.row.flying', tags: ['Flight'] },
  { id: 'arcade', nameKey: 'store.row.arcade', tags: ['Puzzle', 'Arcade', 'Comedy', 'Shooter', 'Arena', 'Tank Battle', 'Artillery', '2D Platformer'] },
];
function storeRowGames(row) {
  if (row.match) return state.store.filter(row.match);
  const set = new Set(row.tags || []);
  return state.store.filter(g => (g.tagKeys || g.tags || []).some(x => set.has(x)));
}
function featuredStore() {
  const want = ['store-0ad', 'store-endless-sky', 'store-supertuxkart', 'store-wesnoth', 'store-flightgear'];
  const list = want.map(id => state.store.find(g => g.id === id)).filter(Boolean);
  return list.length ? list : state.store.slice(0, 3);
}
function viewStore() {
  const wrap = h('div');
  const refocus = () => setTimeout(() => { const el = $('storeSearch'); if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* search input */ } } }, 0);
  const search = h('input', { type: 'search', id: 'storeSearch', placeholder: t('store.search'), 'aria-label': t('store.search'), value: ui.storeQuery, oninput: e => { ui.storeQuery = e.target.value; if ($('storeGrid') && !ui.storeRow) updateStoreGrid(); else { ui.storeRow = ''; draw(true); refocus(); } } });
  wrap.append(h('div', { class: 'pagehead' },
    h('div', null, h('h1', null, t('store.title')), h('p', null, t('store.subtitle'))),
    h('div', { class: 'searchbox' }, icon('search'), search)));
  const filtering = !!(ui.storeQuery || ui.storeTag);
  const chips = h('div', { class: 'chips' },
    h('button', { class: 'chip' + (!ui.storeTag ? ' on' : ''), type: 'button', onclick: () => { ui.storeTag = ''; ui.storeRow = ''; draw(true); } }, t('store.all')),
    storeTags().map(tag => h('button', { class: 'chip' + (ui.storeTag === tag ? ' on' : ''), type: 'button', onclick: () => { ui.storeTag = tag; ui.storeRow = ''; draw(true); } }, tag)));
  wrap.append(h('div', { class: 'store-bar' }, chips, h('span', { class: 'store-count', id: 'storeCount' }, (filtering || ui.storeRow ? filteredStore().length : state.store.length) + ' / ' + state.store.length)));
  if (!filtering && !ui.storeRow) {
    // featured carousel
    const feats = featuredStore();
    if (feats.length) {
      const idx = ((ui.shopIndex % feats.length) + feats.length) % feats.length;
      const f = feats[idx];
      wrap.append(h('section', { class: 'shophero', 'aria-label': t('store.featured') },
        h('img', { class: 'bg', src: f.banner || f.cover || f.icon, alt: '' }),
        h('div', { class: 'shade' }),
        h('div', { class: 'in' },
          h('span', { class: 'badge brass' }, t('store.featured')),
          h('h2', null, f.name),
          h('p', null, f.shortDescription || ''),
          h('div', { class: 'row' }, storePlatforms(f), h('span', { class: 'badge brass' }, t('store.free'))),
          h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'main focusable', type: 'button', onclick: () => openStore(f.id) }, t('store.openStorePage')))),
        h('div', { class: 'shopctl' },
          h('button', { class: 'focusable', type: 'button', 'aria-label': t('store.prev'), onclick: () => { ui.shopIndex = (idx - 1 + feats.length) % feats.length; draw(true); } }, '‹'),
          h('div', { class: 'dots' }, feats.map((_, i) => h('button', { type: 'button', class: 'dotb' + (i === idx ? ' on' : ''), 'aria-label': String(i + 1), onclick: () => { ui.shopIndex = i; draw(true); } }, ''))),
          h('button', { class: 'focusable', type: 'button', 'aria-label': t('store.next'), onclick: () => { ui.shopIndex = (idx + 1) % feats.length; draw(true); } }, '›'))));
    }
    for (const row of STORE_ROWS) {
      const list = storeRowGames(row);
      if (!list.length) continue;
      wrap.append(h('section', { class: 'section shoprow' },
        h('div', { class: 'section-head' }, h('h2', null, t(row.nameKey)), h('button', { class: 'text', type: 'button', onclick: () => { ui.storeRow = row.id; draw(true); $('view').scrollTop = 0; } }, t('store.seeAll') + ' →')),
        h('div', { class: 'rowrail' }, list.slice(0, 6).map(g => storeTile(g, true)))));
    }
    return wrap;
  }
  if (ui.storeRow && !filtering) {
    const row = STORE_ROWS.find(r => r.id === ui.storeRow);
    if (row) {
      const list = storeRowGames(row);
      wrap.append(h('div', { class: 'section-head' }, h('h2', null, t(row.nameKey)), h('button', { class: 'text', type: 'button', onclick: () => { ui.storeRow = ''; draw(true); } }, '← ' + t('store.backShop'))));
      wrap.append(h('div', { id: 'storeGrid', class: 'section' }, h('div', { class: 'grid' }, list.map(g => storeTile(g)))));
      return wrap;
    }
  }
  wrap.append(h('div', { id: 'storeGrid', class: 'section' }, storeGrid()));
  return wrap;
}
function openStore(id) { ui.view = 'storeDetail'; ui.storeId = id; ui.storeTab = 'about'; ui.reviews = null; ui.posts = null; ui.stars = 5; ui.reviewText = ''; ui.reviewEditing = false; $('view').scrollTop = 0; draw(true); setTimeout(() => focusFirst(), 40); }
async function loadReviews(gameId) {
  let r = null;
  try { r = await bridge.do('getReviews', { game: gameId }); } catch { r = null; }
  if (r) { state = r; ui.reviews = { reviews: r.reviews || [], score: r.score || 0, count: r.count || 0, error: r.error || '' }; draw(true); }
  else ui.reviews = { reviews: [], score: 0, count: 0, error: genericError() };
}
async function loadPosts(gameId) {
  let r = null;
  try { r = await bridge.do('getPosts', { game: gameId }); } catch { r = null; }
  if (r) { state = r; ui.posts = { posts: r.posts || [], error: r.error || '' }; draw(true); }
  else ui.posts = { posts: [], error: genericError() };
}
function reviewTab(g) {
  const box = h('div', { class: 'tabpane' });
  if (!ui.reviews) { box.append(h('div', { class: 'skel skel-score' }), h('div', { class: 'skel' }), h('div', { class: 'skel short' })); loadReviews(g.id); return box; }
  if (ui.reviews.error) box.append(h('p', { class: 'muted' }, ui.reviews.error));
  const score = ui.reviews.score || 0;
  box.append(h('div', { class: 'rev-summary' },
    h('span', { class: 'rev-score' }, ui.reviews.score ? Number(ui.reviews.score).toFixed(1) : '–'),
    h('div', { class: 'rev-meta' },
      h('span', { class: 'stars', 'aria-hidden': 'true' }, stars(score)),
      h('div', { class: 'small' }, t('reviews.summary', { score: ui.reviews.score || '–', count: ui.reviews.count })))));
  const form = h('form', { class: 'panel', onsubmit: async e => {
    e.preventDefault();
    const text = $('reviewText')?.value.trim() || '';
    if (text.length < 3) return;
    const r = await act('postReview', { game: g.id, stars: ui.stars, text });
    if (!r.error) { ui.reviews = { reviews: r.reviews || [], score: r.score || 0, count: r.count || 0 }; ui.reviewText = ''; ui.reviewEditing = false; draw(true); }
  } });
  const pick = h('div', { class: 'starpick' }, ...[1, 2, 3, 4, 5].map(n => h('button', { type: 'button', class: n <= ui.stars ? 'on' : '', 'aria-label': t('reviews.nStars', { n }), onclick: () => { ui.stars = n; draw(true); } }, icon('star'))));
  form.append(h('h3', null, t('reviews.write')), pick, h('textarea', { id: 'reviewText', maxlength: '600', placeholder: t('reviews.placeholder'), value: ui.reviewText || '' }), h('div', { class: 'row end' }, h('button', { class: 'main', type: 'submit' }, t('reviews.post'))));
  box.append(form);
  const list = ui.reviews.reviews.slice().sort((a, b) => b.at - a.at);
  if (!list.length) box.append(emptyState('empty-reviews', t('reviews.none')));
  for (const r of list) {
    box.append(h('div', { class: 'review' },
      h('div', { class: 'rhead' }, h('span', { class: 'stars' }, stars(r.stars)), h('b', null, r.by), r.edited ? h('span', { class: 'small' }, t('reviews.edited')) : null, h('span', { class: 'small' }, fmtDate(r.at)), h('span', { class: 'grow' }),
        h('button', { class: 'text sm' + (r.helped ? ' on' : ''), type: 'button', onclick: async () => { const n = await act('helpfulReview', { id: r.id }); if (!n.error) loadReviews(g.id); } }, r.helpfulCount ? t('reviews.helpfulCount', { n: r.helpfulCount }) : t('reviews.helpful')),
        r.mine ? h('button', { class: 'text sm', type: 'button', onclick: () => { ui.stars = r.stars; ui.reviewText = r.text; ui.reviewEditing = true; draw(true); setTimeout(() => $('reviewText')?.focus(), 30); } }, t('reviews.edit')) : null,
        r.mine ? h('button', { class: 'text sm', type: 'button', onclick: async () => { const n = await act('deleteReview', { id: r.id }); if (!n.error) loadReviews(g.id); } }, t('reviews.delete')) : null,
        r.canHide ? h('button', { class: 'text sm', type: 'button', onclick: async () => { const n = await act('hideReview', { id: r.id, game: g.id }); if (!n.error) loadReviews(g.id); } }, t('community.hide')) : null,
        h('button', { class: 'text sm', type: 'button', onclick: async () => { const why = await promptAsk({ title: t('community.report'), text: t('community.reportWhy') }); if (why == null) return; await act('reportReview', { id: r.id, reason: why }); } }, t('community.report'))),
      h('p', null, r.text)));
  }
  return box;
}
function postNode(post, all, g, depth) {
  const kids = all.filter(p => p.parent === post.id && !(p.hidden && !p.canHide));
  const node = h('div', { class: 'post' },
    h('div', { class: 'rhead row' }, h('b', null, post.by), h('span', { class: 'small' }, fmtDate(post.at)), h('span', { class: 'grow' }),
      post.hidden ? h('span', { class: 'badge warn' }, t('community.hidden')) : null,
      h('button', { class: 'text sm', type: 'button', onclick: () => { ui.replyTo = post.id; draw(true); setTimeout(() => $('postText')?.focus(), 30); } }, t('community.reply')),
      post.canHide ? h('button', { class: 'text sm', type: 'button', onclick: async () => { const n = await act('hidePost', { id: post.id, game: g.id }); if (!n.error) loadPosts(g.id); } }, t('community.hide')) : null,
      h('button', { class: 'text sm', type: 'button', onclick: async () => { const why = await promptAsk({ title: t('community.report'), text: t('community.reportWhy') }); if (why == null) return; await act('reportPost', { id: post.id, reason: why }); } }, t('community.report'))),
    h('div', { class: 'pbody' }, post.text));
  if (kids.length) node.append(h('div', { class: 'replies' }, kids.map(k => postNode(k, all, g, depth + 1))));
  return node;
}
function discussTab(g) {
  const box = h('div');
  if (!ui.posts) { box.append(h('div', { class: 'skel' }), h('div', { class: 'skel short' })); loadPosts(g.id); return box; }
  if (ui.posts.error) box.append(h('p', { class: 'muted' }, ui.posts.error));
  const form = h('form', { class: 'panel', onsubmit: async e => {
    e.preventDefault();
    const text = $('postText')?.value.trim() || '';
    if (!text) return;
    const r = await act('postPost', { game: g.id, text, parent: ui.replyTo || null });
    if (!r.error) { ui.posts = { posts: r.posts || [] }; ui.replyTo = null; draw(true); }
  } });
  form.append(h('h3', null, ui.replyTo ? t('community.replying') : t('community.newPost')),
    h('textarea', { id: 'postText', maxlength: '1500', placeholder: t('community.placeholder') }),
    h('div', { class: 'row end' }, ui.replyTo ? h('button', { type: 'button', onclick: () => { ui.replyTo = null; draw(true); } }, t('common.cancel')) : null, h('button', { class: 'main', type: 'submit' }, t('community.post'))));
  box.append(form);
  const all = ui.posts.posts || [];
  const roots = all.filter(p => !p.parent && !(p.hidden && !p.canHide));
  if (!roots.length) box.append(emptyState('empty-reviews', t('community.none')));
  for (const p of roots) box.append(postNode(p, all, g, 0));
  return box;
}
function patchTab(g) {
  const notes = (state.patches && state.patches[g.id]) || [];
  if (!notes.length) return emptyState('empty-downloads', t('patches.none'));
  return h('div', { class: 'panel' }, notes.map(n => h('div', { class: 'patchnote' },
    h('div', { class: 'row' }, h('span', { class: 'badge brass' }, n.type === 'rollback' ? t('patches.rollback') : n.type === 'update' ? t('patches.update') : t('patches.install')), n.version ? h('b', null, n.version) : null, h('span', { class: 'small' }, fmtDate(Math.floor((n.at || 0) / 1000)))),
    h('p', { class: 'muted' }, n.notes || ''))));
}
async function showLicense(g) {
  let text = '';
  try { if (g.licenseFile) text = await (await fetch(g.licenseFile)).text(); } catch { text = ''; }
  showLog((g.name + ' — ' + g.license), text || t('store.licenseMissing', { url: g.licenseUrl || g.projectUrl }));
}
function shotButton(src, alt) {
  return h('button', { class: 'shotbtn focusable', type: 'button', 'aria-label': alt, onclick: () => { $('shotImg').src = src; $('shotImg').alt = alt; $('shotDialog').showModal(); } },
    h('img', { src, alt, loading: 'lazy' }));
}
function viewStoreDetail() {
  const g = state.store.find(x => x.id === ui.storeId);
  if (!g) { ui.view = 'store'; return viewStore(); }
  const lib = state.games.find(x => x.id === g.id);
  const job = state.downloads.find(j => j.gameId === g.id && ['queued', 'downloading', 'paused'].includes(j.state));
  const wrap = h('div');
  wrap.append(h('button', { class: 'backbtn focusable', type: 'button', onclick: () => { ui.view = 'store'; draw(true); setTimeout(() => focusFirst(), 40); } }, icon('back'), t('common.back')));
  wrap.append(h('section', { class: 'detailhero storehero' },
    h('img', { class: 'bg', src: g.banner || (g.screenshots && g.screenshots[0]) || g.cover || g.icon || 'art/other.svg', alt: '' }),
    h('div', { class: 'shade' }),
    h('div', { class: 'in' }, h('img', { class: 'ficon', src: g.cover || g.icon || 'art/other.svg', alt: '' }),
      h('div', { class: 'herotext' }, h('div', { class: 'row' }, h('span', { class: 'badge brass' }, t('store.free')), storePlatforms(g)), h('h1', null, g.name), h('div', { class: 'small' }, g.developer)))));
  const actions = h('div', { class: 'actions' });
  if (job) {
    actions.append(h('span', { class: 'badge warn' }, job.state === 'paused' ? t('downloads.paused') : job.state === 'queued' ? t('downloads.queued') : t('downloads.downloading')));
    if (job.state === 'downloading') actions.append(h('button', { class: 'focusable', onclick: () => act('downloadPause', { id: g.id }) }, icon('pause'), t('downloads.pause')));
    if (job.state === 'paused') actions.append(h('button', { class: 'main focusable', onclick: async () => { const r = await act('downloadResume', { id: g.id }); if (!r?.error) showToast(t('downloads.downloading') + ' · ' + g.name); } }, icon('play'), t('downloads.resume')));
    actions.append(h('button', { class: 'focusable', onclick: () => act('downloadCancel', { id: g.id }) }, icon('x'), t('downloads.cancel')));
  } else {
    const playable = lib && (lib.run || lib.downloadState === 'installed');
    const installerReady = lib && ['needsInstaller', 'installer-opened', 'error'].includes(lib.downloadState);
    if (playable || installerReady) actions.append(h('button', { class: 'main big focusable', type: 'button', onclick: () => act('play', { id: g.id }) }, icon('play'), playable ? t('game.play') : t('store.openInstaller')));
    if (!g.inLibrary) {
      actions.append(h('button', { class: (g.downloadAvailable ? '' : 'main') + ' focusable', type: 'button', onclick: async () => { const r = await act('storeAdd', { id: g.id }); if (!r?.error) showToast(t('status.added') + ' · ' + g.name); } }, icon('plus'), t('store.add')));
    }
    if (g.downloadAvailable) {
      if (!g.inLibrary || !playable) actions.append(h('button', { class: (g.inLibrary ? '' : 'main') + ' big focusable', type: 'button', onclick: async () => { const r = await act('storeInstall', { id: g.id }); if (!r?.error) showToast(t('downloads.downloading') + ' · ' + g.name); } }, icon('down'), g.inLibrary ? t('store.install') : t('store.getInstall')));
      else actions.append(h('button', { class: 'focusable', type: 'button', onclick: () => act('storeInstall', { id: g.id }) }, t('store.reinstall')));
    } else {
      actions.append(h('span', { class: 'badge warn' }, t('store.pendingBuild')));
    }
    if (g.inLibrary) { actions.append(h('button', { class: 'focusable', type: 'button', onclick: () => act('verify', { id: g.id }) }, t('game.verify')), h('button', { class: 'danger focusable', type: 'button', onclick: () => act('uninstall', { id: g.id }) }, t('game.remove'))); }
  }
  wrap.append(actions);
  const info = g.downloadInfo || {};
  const dl = (g.downloads && g.downloads[state.system]) || {};
  const platformName = ({ mac: 'macOS', win: 'Windows', linux: 'Linux' }[state.system]) || state.system;
  const meta = h('div', { class: 'detailmeta' });
  if (g.developer) meta.append(h('span', null, g.developer));
  if (g.license) meta.append(h('span', null, g.license));
  loadScore(g.id); const sb = scoreBadge(g.id); if (sb) meta.append(sb);
  meta.append(h('span', { class: 'badge ' + (dl.status === 'verified' || dl.status === 'flatpak' ? 'good' : 'warn') }, t('store.platformBuild') + ' ' + platformName));
  wrap.append(meta);
  if (!g.downloadAvailable) wrap.append(h('p', { class: 'muted pending-note' }, t('store.pendingNote') + ' ' + (info.note || '')));
  if (lib?.busy) wrap.append(h('p', { class: 'small' }, lib.busy));
  if (lib?.downloadError) wrap.append(h('p', { class: 'muted pending-note', role: 'status' }, lib.downloadError));
  const tabs = [['about', t('tabs.about')], ['reviews', t('tabs.reviews')], ['discussion', t('tabs.discussion')], ['patches', t('tabs.patches')]];
  wrap.append(h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) => h('button', { class: 'tab focusable' + (ui.storeTab === id ? ' on' : ''), role: 'tab', type: 'button', onclick: () => { ui.storeTab = id; draw(true); if (id === 'reviews' && !ui.reviews) loadReviews(g.id); if (id === 'discussion' && !ui.posts) loadPosts(g.id); } }, label))));
  if (ui.storeTab === 'about') {
    const desc = h('div', { class: 'detaildesc' });
    const lead = h('p', { class: 'lead', dir: 'auto' }, g.shortDescription || ''); lead.style.whiteSpace = 'pre-wrap';
    const body = h('p', { dir: 'auto' }, g.description || ''); body.style.whiteSpace = 'pre-wrap';
    desc.append(lead, body);
    if (g.tags?.length) desc.append(h('div', { class: 'chips' }, g.tags.map(tag => h('span', { class: 'badge' }, tag))));
    desc.append(h('h3', { class: 'subhead' }, t('store.screenshots')),
      g.screenshots?.length
        ? h('div', { class: 'shots' }, g.screenshots.map((s, i) => shotButton(s, g.name + ' ' + t('store.screenshot', { n: i + 1 }))))
        : h('p', { class: 'small muted noshots', role: 'note' }, t('game.noScreenshots')));
    desc.append(achievementsPanel(g));
    const infoGrid = h('dl', { class: 'infogrid' });
    const addInfo = (label, value) => { infoGrid.append(h('dt', null, label), h('dd', null, value)); };
    addInfo(t('store.developer'), g.developer);
    addInfo(t('store.authors'), g.authors || g.developer);
    if (g.license) addInfo(t('store.license'), g.license);
    addInfo(t('store.project'), h('a', { href: g.projectUrl, target: '_blank', rel: 'noopener' }, g.projectUrl));
    if (g.sourceUrl) addInfo(t('store.source'), h('a', { href: g.sourceUrl, target: '_blank', rel: 'noopener' }, g.sourceUrl));
    addInfo(t('store.controller'), t('support.' + (g.controllerSupport || 'unknown')));
    addInfo('Steam Deck', t('deck.' + (g.steamDeck || 'unknown')));
    const side = h('aside', { class: 'detailside' },
      h('div', { class: 'panel' }, h('h3', null, t('store.details')), infoGrid,
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'sm', type: 'button', onclick: () => showLicense(g) }, t('store.viewLicense')), g.licenseUrl ? h('a', { href: g.licenseUrl, target: '_blank', rel: 'noopener', class: 'small' }, t('store.licenseOnline')) : null)),
      h('div', { class: 'panel' },
        h('h3', null, t('store.platformBuild') + ' ' + platformName),
        h('p', { class: 'small' }, dl.status === 'verified' ? (dl.label || '') : dl.status === 'flatpak' ? (dl.label || 'Flatpak') : t('store.pendingBuild')),
        h('p', { class: 'small', style: 'margin-top:6px' }, t('store.credit', { dev: g.developer }))),
      h('div', { class: 'panel' },
        h('h3', null, t('store.features')),
        h('ul', { class: 'chips' }, (g.features || []).map(f => h('li', { class: 'badge' }, f))),
        h('p', { class: 'small', style: 'margin-top:10px' }, t('store.licenceNotice', { license: g.license || '', dev: g.developer }))));
    wrap.append(h('div', { class: 'detailcol' }, desc, side));
  } else if (ui.storeTab === 'reviews') wrap.append(reviewTab(g));
  else if (ui.storeTab === 'discussion') wrap.append(discussTab(g));
  else wrap.append(patchTab(g));
  return wrap;
}

/* ---------- quick search ---------- */
function searchResults() {
  const box = h('div', { id: 'searchResults' });
  const q = ui.searchQuery.trim();
  if (!q) { box.append(emptyState('empty-search', t('search.hint'))); return box; }
  const n = norm(q);
  const lib = state.games.filter(g => norm([g.name, g.developer, g.studio, (g.tags || []).join(' '), g.blurb].join(' ')).includes(n));
  const store = state.store.filter(g => norm([g.name, g.developer, (g.tags || []).join(' '), g.shortDescription].join(' ')).includes(n));
  if (!lib.length && !store.length) { box.append(emptyState('empty-search', t('store.none'))); return box; }
  if (lib.length) box.append(h('section', { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', null, t('home.libraryTitle')), h('span', { class: 'small' }, String(lib.length))),
    h('div', { class: 'grid' }, lib.map(gameTile))));
  if (store.length) box.append(h('section', { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', null, t('nav.store')), h('span', { class: 'small' }, String(store.length))),
    h('div', { class: 'grid' }, store.map(storeTile))));
  return box;
}
function viewSearch() {
  const wrap = h('div');
  const input = h('input', { type: 'search', id: 'globalSearch', placeholder: t('search.placeholder'), 'aria-label': t('search.placeholder'), value: ui.searchQuery, oninput: e => { ui.searchQuery = e.target.value; const old = $('searchResults'); if (old) old.replaceWith(searchResults()); } });
  wrap.append(h('div', { class: 'pagehead' },
    h('div', null, h('h1', null, t('search.quick')), h('p', null, t('search.hint'))),
    h('div', { class: 'searchbox' }, icon('search'), input)));
  wrap.append(searchResults());
  return wrap;
}
function openQuickSearch() {
  if (!state || (!state.account && !state.settings.guest)) return;
  ui.view = 'search'; ui.searchQuery = ''; $('view').scrollTop = 0;
  draw(true);
  setTimeout(() => { const el = $('globalSearch'); if (el) el.focus(); }, 40);
}

/* ---------- library ---------- */
function smartList() { try { return JSON.parse(localStorage.getItem('oasis.smart') || '[]'); } catch { return []; } }
function matchRule(g, rule, value) { return COL.matchRule(g, rule, value); }
function filterLibrary() {
  const list = COL.filterGames(state.games, ui.libFilter, smartList());
  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), LANG === 'en' ? undefined : LANG);
  const sort = ui.libSort || 'name';
  if (sort === 'playtime') list.sort((a, b) => (b.seconds || 0) - (a.seconds || 0) || byName(a, b));
  else if (sort === 'lastPlayed') list.sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || (b.seconds || 0) - (a.seconds || 0) || byName(a, b));
  else if (sort === 'size') list.sort((a, b) => (b.size || 0) - (a.size || 0) || byName(a, b));
  else list.sort(byName);
  return list;
}
function openGame(id) {
  if (String(id).startsWith('store-')) { openStore(id); return; }
  ui.view = 'game'; ui.gameId = id; $('view').scrollTop = 0; draw(true); setTimeout(() => focusFirst(), 40);
}
function scoreBadge(id) {
  const s = ui.scores[id];
  if (!s) return null;
  return s.count
    ? h('span', { class: 'badge brass scorebadge' }, '★ ' + t('game.scoreLabel', { score: Number(s.score).toFixed(1), count: s.count }))
    : h('span', { class: 'badge dim' }, t('game.noReviews'));
}
function loadScore(id) {
  if (ui.scores[id] !== undefined) return;
  ui.scores[id] = null;
  try {
    bridge.do('getReviews', { game: id }).then(r => {
      if (!r || r.error) return;
      ui.scores[id] = { score: Number(r.score) || 0, count: Number(r.count) || 0 };
      if ((ui.view === 'game' && ui.gameId === id) || (ui.view === 'storeDetail' && ui.storeId === id)) draw();
    }).catch(() => {});
  } catch { /* offline: no score badge */ }
}
function libRow(g) {
  const canPlay = g.kind !== 'upcoming' && (g.installed || g.kind === 'web');
  const hasCover = !!(g.cover || g.kind !== 'external');
  const thumb = g.cover || g.art || g.icon || 'art/other.svg';
  return h('article', { class: 'librow focusable', tabindex: '0', role: 'button', 'aria-label': g.name, onclick: e => { if (!e.target.closest('button')) openGame(g.id); }, onkeydown: e => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openGame(g.id); } } },
    h('div', { class: 'libthumb' + (hasCover ? '' : ' icon') }, h('img', { src: thumb, alt: '', loading: 'lazy', decoding: 'async' })),
    h('div', { class: 'libmain' }, h('b', null, g.name), h('span', { class: 'small' }, statusText(g) || g.developer || g.studio || '')),
    h('span', { class: 'badge dim libtime' }, g.seconds ? fmtTime(g.seconds) : t('game.notPlayed')),
    tilePrimary(g, canPlay));
}
function viewLibrary() {
  const wrap = h('div');
  const reset = () => { ui.libShown = 48; };
  const sortSel = h('select', { id: 'libSort', 'aria-label': t('sort.label'), onchange: e => { ui.libSort = e.target.value; reset(); draw(true); } },
    ...[['name', 'sort.name'], ['playtime', 'sort.playtime'], ['lastPlayed', 'sort.lastPlayed'], ['size', 'sort.size']].map(([v, k]) => h('option', { value: v, selected: (ui.libSort || 'name') === v }, t(k))));
  const viewToggle = h('div', { class: 'viewtoggle', role: 'group', 'aria-label': t('library.viewGrid') + ' / ' + t('library.viewList') },
    h('button', { type: 'button', class: 'focusable' + (ui.libView !== 'list' ? ' on' : ''), 'aria-label': t('library.viewGrid'), title: t('library.viewGrid'), onclick: () => { ui.libView = 'grid'; try { localStorage.setItem('oasis.libView', 'grid'); } catch { /* private */ } reset(); draw(true); } }, icon('grid')),
    h('button', { type: 'button', class: 'focusable' + (ui.libView === 'list' ? ' on' : ''), 'aria-label': t('library.viewList'), title: t('library.viewList'), onclick: () => { ui.libView = 'list'; try { localStorage.setItem('oasis.libView', 'list'); } catch { /* private */ } reset(); draw(true); } }, icon('list')));
  wrap.append(h('div', { class: 'pagehead' },
    h('div', null, h('h1', null, t('library.title')), h('p', null, t('library.subtitle'))),
    h('div', { class: 'row' },
      h('button', { class: 'focusable', type: 'button', disabled: state.scanning, onclick: () => act('scan') }, icon('scan'), state.scanning ? t('library.scanning') : t('library.scan')),
      h('button', { class: 'focusable', type: 'button', onclick: async () => { let p = null; try { p = await bridge.do('pickExternal', {}); } catch { p = null; } if (!p || !p.pickedPath) return; state = p; const name = await promptAsk({ title: t('library.addFile'), text: t('library.addFileName'), value: p.pickedName }); if (name) await act('addExternal', { name, path: p.pickedPath }); } }, t('library.addFile')),
      h('label', { class: 'inline sortsel' }, h('span', { class: 'small' }, t('sort.label')), sortSel),
      viewToggle)));
  if (state.scan) {
    const results = state.scan.results || [];
    wrap.append(h('section', { class: 'panel' },
      h('div', { class: 'row' }, h('h3', { style: null }, t('library.scanResults', { n: results.length })), h('span', { class: 'grow' }), results.length ? h('button', { class: 'main sm focusable', type: 'button', onclick: () => act('addFound', { ids: 'all' }) }, t('library.addAll')) : null),
      results.length ? h('div', null, results.map(r => h('div', { class: 'listrow' },
        r.art ? h('img', { src: r.art, alt: '', width: '48', height: '27', style: 'border-radius:4px;object-fit:cover;background:var(--ink-1000)' }) : null,
        h('div', { class: 'grow' }, h('b', null, r.name), h('span', { class: 'small' }, t('source.' + r.source) + (r.needsSteam ? ' · ' + t('library.needsSteam') : ''))),
        h('span', { class: 'badge' }, t('source.' + r.source)),
        state.games.some(g => g.id === r.id) ? h('span', { class: 'badge good' }, t('library.added')) : h('button', { class: 'sm focusable', type: 'button', onclick: () => act('addFound', { ids: [r.id] }) }, t('library.addThis')))))
        : emptyState('empty-search', t('library.scanNone'))));
  }
  // smart collection chips
  const tags = {};
  for (const g of state.games) for (const tag of g.tags || []) if (!/^(free|caravan games)$/i.test(tag)) tags[tag] = (tags[tag] || 0) + 1;
  const topTags = Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 12).map(x => x[0]);
  const customs = smartList();
  const count = f => COL.countFor(state.games, f, customs);
  const chips = h('div', { class: 'chips' },
    smartDefaults.map(d => h('button', { class: 'chip focusable' + (ui.libFilter === d.id ? ' on' : ''), type: 'button', onclick: () => { ui.libFilter = d.id; reset(); draw(true); } }, t('library.col.' + d.id) + ' · ' + count(d.id))),
    topTags.map(tag => h('button', { class: 'chip focusable' + (ui.libFilter === 'tag:' + tag ? ' on' : ''), type: 'button', onclick: () => { ui.libFilter = 'tag:' + tag; reset(); draw(true); } }, tag + ' · ' + count('tag:' + tag))),
    customs.map((c, i) => h('button', { class: 'chip focusable' + (ui.libFilter === 'smart:' + i ? ' on' : ''), type: 'button', title: t('library.removeSmart'), onclick: async e => { if (e.altKey) { const list = smartList(); list.splice(i, 1); localStorage.setItem('oasis.smart', JSON.stringify(list)); ui.libFilter = 'all'; reset(); draw(true); } else { ui.libFilter = 'smart:' + i; reset(); draw(true); } } }, '★ ' + c.name + ' · ' + count('smart:' + i))),
    h('button', { class: 'chip focusable', type: 'button', onclick: () => $('smartDialog').showModal() }, icon('plus'), t('library.newSmart')));
  const list = filterLibrary();
  wrap.append(h('div', { class: 'section' }, h('div', { class: 'store-bar' }, chips, h('span', { class: 'store-count' }, list.length + ' / ' + state.games.length)), h('p', { class: 'small', style: 'margin-top:8px' }, t('library.smartTip'))));
  const shown = list.slice(0, ui.libShown || 48);
  const more = list.length - shown.length;
  const listNode = ui.libView === 'list'
    ? (shown.length ? h('div', { class: 'liblist' }, shown.map(libRow)) : emptyState('empty-library', t('library.empty')))
    : (shown.length ? h('div', { class: 'libgrid' }, shown.map(gameTile)) : emptyState('empty-library', t('library.empty')));
  wrap.append(h('div', { class: 'section' }, listNode,
    more > 0 ? h('div', { class: 'row center showmore' }, h('button', { class: 'main focusable', type: 'button', onclick: () => { ui.libShown = (ui.libShown || 48) + 48; draw(true); } }, t('library.showMore', { n: more }))) : null));
  return wrap;
}
$('smartCancel').onclick = () => $('smartDialog').close();
$('smartForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('smartName').value.trim();
  if (!name) return;
  const list = smartList();
  list.push({ name, rule: $('smartRule').value, value: $('smartValue').value.trim() });
  localStorage.setItem('oasis.smart', JSON.stringify(list));
  $('smartDialog').close();
  ui.libFilter = 'smart:' + (list.length - 1);
  ui.libShown = 48;
  draw(true);
});

/* ---------- one game ---------- */
function gameAchievements(g) {
  if (g.kind === 'upcoming' || g.kind === 'external') return [];
  return UNLOCKS[g.id] || UNLOCKS._default;
}
function achRow({ id, label, how, unlocked, right, pct, doneText }) {
  return h('div', { class: 'achrow' + (unlocked ? ' on' : ''), 'data-ach': id },
    h('div', { class: 'row achline' },
      h('span', { class: 'badge ' + (unlocked ? 'good' : 'dim') }, icon(unlocked ? 'check' : 'lock'), unlocked ? t('profile.unlocked') : t('profile.locked')),
      h('b', null, label),
      h('span', { class: 'grow' }),
      h('span', { class: 'small' }, right)),
    how ? h('p', { class: 'small muted achhow' }, how) : null,
    pct === null ? null : h('div', { class: 'progress achbar' }, h('i', { class: 'bar', style: 'width:' + pct + '%' })),
    doneText ? h('p', { class: 'small', style: 'margin-top:4px' }, doneText) : null);
}
function achievementsPanel(g) {
  const box = h('div', { class: 'panel achpanel' });
  const reported = Array.isArray(g.reported) ? g.reported : [];
  const tracked = g.kind !== 'upcoming' && g.kind !== 'external';
  const seconds = Math.max(0, Number(g.seconds) || 0);
  const launches = Math.max(0, Number(g.launches) || 0);
  const days = Math.max(0, Number(g.days) || 0);
  const milestones = tracked ? [
    { id: 'first-launch', label: t('ach.firstLaunch'), how: t('ach.firstLaunchHow'), cur: Math.min(launches, 1), total: 1, kind: 'launch' },
    { id: 'first-hour', label: t('ach.firstHour'), how: t('ach.firstHourHow'), cur: Math.min(seconds, 3600), total: 3600, kind: 'hour' },
    { id: 'first-week', label: t('ach.firstWeek'), how: t('ach.firstWeekHow'), cur: Math.min(days, 7), total: 7, kind: 'week' },
  ] : [];
  if (!milestones.length && !reported.length) {
    box.append(h('p', { class: 'small muted', role: 'note' }, t(g.kind === 'external' ? 'ach.externalNone' : 'game.noAchievements')));
  }
  if (milestones.length) {
    const done = milestones.filter(m => m.cur >= m.total).length;
    box.append(h('div', { class: 'row achhead' }, h('span', { class: 'badge brass' }, icon('trophy'), t('game.achCount', { done, total: milestones.length })), h('span', { class: 'small muted' }, t('ach.milestonesLabel'))));
    for (const m of milestones) {
      const unlocked = m.cur >= m.total;
      const pct = Math.round((unlocked ? 1 : m.cur / m.total) * 100);
      let right = unlocked ? t('profile.unlocked') : t('ach.notYet');
      if (!unlocked && m.kind === 'hour') right = t('game.achProgress', { cur: Math.floor(m.cur / 60), total: 60 }) + ' · ' + pct + '%';
      if (!unlocked && m.kind === 'week') right = t('ach.daysProgress', { cur: m.cur, total: 7 }) + ' · ' + pct + '%';
      box.append(achRow({ id: m.id, label: m.label, how: m.how, unlocked, right, pct }));
    }
    box.append(h('p', { class: 'small muted', style: 'margin-top:4px' }, t('ach.clockNote')));
  }
  if (reported.length) {
    box.append(h('h4', { class: 'achsub' }, t('ach.reportedTitle')));
    for (const r of reported) {
      box.append(achRow({ id: 'game-' + r.id, label: r.label, how: r.detail || '', unlocked: true, pct: null,
        right: r.at ? new Date(r.at).toLocaleDateString() : t('ach.reportedByGame') }));
    }
  }
  return h('div', { class: 'achsection' }, h('h3', { class: 'subhead' }, t('game.achievements')), box);
}
function viewGame() {
  const g = state.games.find(x => x.id === ui.gameId);
  if (!g) { ui.view = 'library'; return viewLibrary(); }
  const wrap = h('div');
  wrap.append(h('button', { class: 'backbtn focusable', type: 'button', onclick: () => { ui.view = 'library'; draw(true); setTimeout(() => focusFirst(), 40); } }, icon('back'), t('common.back')));
  const bg = g.banner || g.art || 'art/other.svg';
  const studio = g.studio || g.developer || t('source.' + (g.source || 'oasis'));
  const upcoming = g.kind === 'upcoming';
  const notes = (state.patches && state.patches[g.id]) || [];
  const latestVer = notes.find(n => n.version)?.version;
  loadScore(g.id);
  wrap.append(h('section', { class: 'detailhero gamehero' + (g.flagship ? ' flagship-hero' : '') },
    h('img', { class: 'bg', src: bg, alt: '' }),
    h('div', { class: 'shade' }),
    h('div', { class: 'in' }, g.cover ? h('img', { class: 'coverthumb', src: g.cover, alt: '' }) : null, h('div', { class: 'herotext' },
      h('div', { class: 'row' }, h('span', { class: 'badge brass' }, studio), upcoming ? h('span', { class: 'badge warn' }, t('game.inDevelopment')) : null, g.installed ? h('span', { class: 'badge good' }, t('status.installed')) : null),
      h('h1', null, g.name),
      g.blurb ? h('p', { class: 'heroblurb', dir: 'auto' }, g.blurb) : null))));
  // One big Play or Install button, platform marks, score and play time stay in the first screen.
  const canPlay = g.installed || g.kind === 'web' || g.kind === 'external';
  const bigBtn = upcoming
    ? [h('span', { class: 'badge warn big-badge' }, icon('clock'), t('game.inDevelopment')), h('a', { class: 'btnlink main big focusable', href: 'https://github.com/cadetman11/oasis', target: '_blank', rel: 'noopener' }, icon('external'), t('game.studioSite'))]
    : [h('button', { class: 'main big focusable', type: 'button', disabled: !!g.busy && !g.open, onclick: () => act(g.open ? 'stop' : 'play', { id: g.id }) }, icon(g.open ? 'x' : 'play'), g.open ? t('game.stop') : canPlay ? t('game.play') : t('game.install'))];
  const platforms = g.kind === 'store' ? storePlatforms(g) : h('span', { class: 'plats' }, platMark('mac', true), platMark('win', true), platMark('linux', true));
  const sb = scoreBadge(g.id);
  wrap.append(h('div', { class: 'panel gamebar' },
    h('div', { class: 'row' }, bigBtn),
    h('div', { class: 'gamefacts' }, platforms, sb, h('span', { class: 'badge' + (g.seconds ? '' : ' dim') }, icon('clock'), g.seconds ? t('game.playedTime', { time: fmtTime(g.seconds) }) : t('game.notPlayed')), latestVer ? h('span', { class: 'badge brass' }, t('settings.version', { v: latestVer })) : null)));
  const actions = h('div', { class: 'actions' });
  if (!upcoming) {
    if (g.kind === 'external') {
      actions.append(h('button', { class: 'danger focusable', type: 'button', onclick: () => act('uninstall', { id: g.id }) }, t('game.removeFromLibrary')));
    } else {
      actions.append(h('button', { class: 'focusable', type: 'button', disabled: !!g.busy || g.open, onclick: async () => { const r = await act('install', { id: g.id }); if (!r?.error) showToast(t('downloads.downloading') + ' · ' + g.name); } }, icon('down'), g.installed ? t('game.update') : t('game.download')));
      if (g.installed) {
        actions.append(h('button', { class: 'focusable', type: 'button', disabled: !!g.busy || g.open, onclick: () => act('verify', { id: g.id }) }, icon('check'), t('game.verify')));
        actions.append(h('button', { class: 'focusable', type: 'button', disabled: !!g.busy || g.open, onclick: () => act('rollback', { id: g.id }) }, icon('refresh'), t('game.rollback')));
        actions.append(h('button', { class: 'focusable', type: 'button', disabled: g.open, onclick: () => act('browse', { id: g.id }) }, t('game.browse')));
        actions.append(h('button', { class: 'danger focusable', type: 'button', disabled: !!g.busy || g.open, onclick: () => act('uninstall', { id: g.id }) }, t('game.remove')));
      }
    }
  }
  if (actions.childNodes.length) wrap.append(actions);
  const meta = h('div', { class: 'detailmeta gamemeta' });
  if (g.busy) meta.append(h('span', { class: 'badge warn' }, g.busy));
  if (g.lastPlayed) meta.append(h('span', null, t('game.lastPlayed', { date: fmtDate(g.lastPlayed) })));
  if (g.kind === 'external') meta.append(h('span', { class: 'badge' }, t('source.' + (g.source || 'standalone'))));
  if (g.kind === 'web' && g.offline) meta.append(h('span', { class: 'badge good' }, t('game.playsOffline')));
  if (g.waiting) meta.append(h('span', { class: 'badge warn' }, t('game.waiting')));
  if (meta.childNodes.length) wrap.append(meta);
  const desc = h('div', { class: 'detaildesc' });
  if (g.blurb && !g.flagship) desc.append(h('p', { class: 'lead', dir: 'auto' }, g.blurb));
  if (g.description && g.description !== g.blurb) desc.append(h('p', { dir: 'auto' }, g.description));
  if (g.tags?.length) desc.append(h('div', { class: 'chips' }, g.tags.map(tag => h('span', { class: 'badge' }, tag))));
  if (g.kind === 'external' && g.path) desc.append(h('p', { class: 'small', style: 'margin-top:10px' }, g.path));
  desc.append(h('h3', { class: 'subhead' }, t('store.screenshots')),
    g.screenshots?.length
      ? h('div', { class: 'shots' }, g.screenshots.map((s, i) => shotButton(s, g.name + ' ' + t('store.screenshot', { n: i + 1 }))))
      : h('p', { class: 'small muted noshots', role: 'note' }, t('game.noScreenshots')));
  desc.append(achievementsPanel(g));
  desc.append(h('h3', { class: 'subhead' }, t('patches.title')), patchTab(g));
  const infoGrid = h('dl', { class: 'infogrid' });
  const addInfo = (label, value) => { if (value) infoGrid.append(h('dt', null, label), h('dd', null, value)); };
  addInfo(t('store.developer'), studio);
  addInfo(t('store.license'), g.license || '');
  addInfo(t('store.controller'), t('support.' + (g.controllerSupport || 'unknown')));
  addInfo('Steam Deck', t('deck.' + (g.steamDeck || 'unknown')));
  if (g.kind === 'web' && g.offline) addInfo(t('store.features'), t('game.playsOffline'));
  const side = h('aside', { class: 'detailside' },
    h('div', { class: 'panel' }, h('h3', null, t('store.details')), infoGrid),
    h('div', { class: 'panel' },
      h('h3', null, upcoming ? t('game.inDevelopment') : studio),
      h('p', { class: 'small' }, upcoming ? g.blurb : t('store.credit', { dev: studio })),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('a', { class: 'small', href: 'https://github.com/cadetman11/oasis', target: '_blank', rel: 'noopener' }, t('game.studioSite')))));
  wrap.append(h('div', { class: 'detailcol' }, desc, side));
  if (g.kind === 'store') wrap.append(h('button', { class: 'text', type: 'button', onclick: () => openStore(g.id) }, t('store.openStorePage')));
  return wrap;
}

/* ---------- storage and updates ---------- */
function coverFor(id) {
  const g = state.games.find(x => x.id === id) || state.store.find(x => x.id === id);
  return (g && (g.cover || g.art || g.icon)) || 'art/other.svg';
}
function loadStorage() {
  ui.storageBusy = true;
  let pr;
  try { pr = bridge.do('storage', {}); } catch { pr = null; }
  Promise.resolve(pr).then(r => {
    ui.storageBusy = false;
    if (r && Array.isArray(r.games) && typeof r.total === 'number') { ui.storage = r; ui.storageError = false; }
    else { ui.storage = null; ui.storageError = true; }
    if (ui.view === 'storage') draw();
  }).catch(() => { ui.storageBusy = false; ui.storageError = true; if (ui.view === 'storage') draw(); });
}
function loadUpdates() {
  ui.updatesBusy = true;
  let pr;
  try { pr = bridge.do('updatesList', {}); } catch { pr = null; }
  Promise.resolve(pr).then(r => {
    ui.updatesBusy = false;
    const ok = r && Array.isArray(r.games) && r.games.every(u => u && typeof u.id === 'string' && typeof u.latest === 'string' && typeof u.have === 'string');
    if (ok) { ui.updates = r.games; ui.updatesError = false; }
    else { ui.updates = null; ui.updatesError = true; }
    if (ui.view === 'updates') draw();
  }).catch(() => { ui.updatesBusy = false; ui.updatesError = true; if (ui.view === 'updates') draw(); });
}
function viewUpdates() {
  const wrap = h('div');
  wrap.append(h('div', { class: 'pagehead' },
    h('div', null, h('h1', null, t('updates.title')), h('p', null, t('updates.subtitle'))),
    h('div', { class: 'row' }, h('button', { class: 'focusable', type: 'button', disabled: ui.updatesBusy, onclick: () => { ui.updates = null; ui.updatesBusy = false; draw(true); } }, icon('refresh'), ui.updatesBusy ? t('updates.checking') : t('updates.check')))));
  if (!ui.updates && !ui.updatesError) { wrap.append(h('p', { class: 'small muted' }, t('updates.checking'))); return wrap; }
  if (ui.updatesError && !ui.updates) { wrap.append(h('p', { class: 'small muted' }, genericError())); return wrap; }
  const list = ui.updates || [];
  if (!list.length) {
    wrap.append(h('div', { class: 'panel updatenone' }, h('p', null, t('updates.none')), h('p', { class: 'small muted', style: 'margin-top:6px' }, t('updates.note'))));
    return wrap;
  }
  const rows = list.map(u => {
    const g = state.games.find(x => x.id === u.id) || state.store.find(x => x.id === u.id);
    return h('div', { class: 'listrow updaterow' },
      h('div', { class: 'libthumb' }, h('img', { src: coverFor(u.id), alt: '', loading: 'lazy' })),
      h('div', { class: 'grow' }, h('b', null, u.name),
        h('div', { class: 'small' }, t('updates.have', { v: u.have }) + ' · ' + t('updates.new', { v: u.latest }))),
      h('button', { class: 'main sm focusable', type: 'button', disabled: !!(g && g.busy), onclick: async () => {
        const r = u.kind === 'store' ? await act('storeInstall', { id: u.id }) : await act('install', { id: u.id });
        if (!r?.error) showToast(t('downloads.downloading') + ' · ' + u.name);
        ui.updates = null; ui.updatesBusy = false; draw(true);
      } }, icon('down'), t('game.update')));
  });
  wrap.append(h('div', { class: 'panel updatelist' }, rows), h('p', { class: 'small muted', style: 'margin-top:10px' }, t('updates.note')));
  return wrap;
}
function viewStorage() {
  const wrap = h('div');
  const st = ui.storage, custom = !!(state.settings && state.settings.installDir);
  const defaultDir = state.settings?.defaultGamesDir || st?.defaultFolder || '';
  const shownDir = (state.settings && state.settings.installDir) || st?.folder || defaultDir || '';
  wrap.append(h('div', { class: 'pagehead' },
    h('div', null, h('h1', null, t('storage.title')), h('p', null, t('storage.subtitle')))));
  if (shownDir) wrap.append(h('div', { class: 'panel storagefolder' },
    h('div', { class: 'row' }, h('h3', null, t('storage.installFolder')), h('span', { class: 'badge ' + (custom ? 'brass' : 'dim') }, custom ? t('storage.installFolder') : t('storage.installFolderDefault'))),
    h('code', { class: 'pathline' }, shownDir),
    h('p', { class: 'small muted', style: 'margin-top:6px' }, t('storage.installFolderHint'))));
  if (ui.storageError && !st) { wrap.append(h('p', { class: 'small muted' }, t('storage.failed'))); return wrap; }
  if (!st) { wrap.append(h('p', { class: 'small muted' }, t('storage.measuring'))); return wrap; }
  const measured = st.games.filter(g => typeof g.bytes === 'number');
  wrap.append(h('div', { class: 'panel storagetotal' },
    h('div', null, h('span', { class: 'small' }, t('storage.total')), h('div', { class: 'bigsize' }, fmtBytes(st.total))),
    h('span', { class: 'small muted' }, t('storage.usedBy', { n: measured.length, size: fmtBytes(st.total) }))));
  if (!st.games.length) { wrap.append(emptyState('empty-library', t('storage.none'))); return wrap; }
  wrap.append(h('div', { class: 'panel storagelist' }, st.games.map(g => h('div', { class: 'listrow storagerow' },
    h('div', { class: 'libthumb' }, h('img', { src: coverFor(g.id), alt: '', loading: 'lazy' })),
    h('div', { class: 'grow' }, h('b', null, g.name),
      h('div', { class: 'small' }, typeof g.bytes === 'number' ? fmtBytes(g.bytes) : (g.note === 'flatpak' ? t('storage.flatpak') : g.note === 'app' ? t('storage.appInstaller') : t('storage.missing'))),
      typeof g.bytes === 'number' && g.folder ? h('code', { class: 'pathline small' }, g.folder) : null),
    g.note === '' ? h('div', { class: 'row storageacts' },
      h('button', { class: 'sm focusable', type: 'button', onclick: () => act('browse', { id: g.id }) }, icon('external'), t('game.browse')),
      h('button', { class: 'sm danger focusable', type: 'button', onclick: async () => { await act('uninstall', { id: g.id }); ui.storage = null; ui.storageBusy = false; draw(true); } }, t('game.uninstall'))) : null))));
  return wrap;
}

/* ---------- downloads ---------- */
function jobRow(j, queuePos) {
  const pct = j.total ? Math.min(100, Math.round(j.received / j.total * 100)) : 0;
  const stateLabel = t('downloads.' + j.state);
  return h('div', { class: 'dljob state-' + j.state, 'data-job': j.id },
    h('div', { class: 'dlhead' }, h('b', null, j.name), queuePos ? h('span', { class: 'badge queuepos' }, t('downloads.queuePos', { n: queuePos })) : null, h('span', { class: 'badge ' + (j.state === 'done' ? 'good' : j.state === 'error' ? 'warn' : 'brass') }, stateLabel), h('span', { class: 'small' }, j.kind || '')),
    h('div', { class: 'progress' }, h('i', { class: 'bar', style: 'width:' + pct + '%' })),
    h('div', { class: 'dlmeta' },
      h('span', { class: 'amt' }, fmtBytes(j.received) + (j.total ? ' / ' + fmtBytes(j.total) : '') + (j.total ? ' · ' + pct + '%' : '')),
      j.state === 'downloading' ? h('span', { class: 'spd' }, fmtBytes(j.speed) + '/s') : null,
      j.error ? h('span', null, j.error) : null),
    h('div', { class: 'row' },
      j.state === 'downloading' ? h('button', { class: 'sm focusable', type: 'button', onclick: () => act('downloadPause', { id: j.gameId }) }, icon('pause'), t('downloads.pause')) : null,
      ['paused', 'error'].includes(j.state) ? h('button', { class: 'sm main focusable', type: 'button', onclick: async () => { const r = await act('downloadResume', { id: j.gameId }); if (!r?.error) showToast(t('downloads.downloading') + ' · ' + j.name); } }, icon(j.state === 'error' ? 'refresh' : 'play'), j.state === 'error' ? t('downloads.retry') : t('downloads.resume')) : null,
      ['downloading', 'queued', 'paused'].includes(j.state) ? h('button', { class: 'sm danger focusable', type: 'button', onclick: () => act('downloadCancel', { id: j.gameId }) }, icon('x'), t('downloads.cancel')) : null,
      ['done', 'error', 'cancelled'].includes(j.state) ? h('button', { class: 'sm focusable', type: 'button', onclick: () => act('downloadRemove', { id: j.id, gameId: j.gameId }) }, icon('x'), t('downloads.remove')) : null,
      h('span', { class: 'grow' }),
      j.gameId ? h('button', { class: 'sm text focusable', type: 'button', onclick: () => openStore(j.gameId) }, t('common.open'), icon('external')) : null));
}
function viewDownloads() {
  const wrap = h('div');
  wrap.append(h('div', { class: 'pagehead' }, h('div', null, h('h1', null, t('downloads.title')), h('p', null, t('downloads.subtitle')))));
  const speed = h('input', { id: 'speedInput', type: 'number', min: '0', max: '1048576', value: state.speedLimitKB || 0, style: 'width:140px' });
  const all = state.downloads || [];
  const active = all.filter(j => ['downloading', 'queued'].includes(j.state)).length;
  const paused = all.filter(j => j.state === 'paused').length;
  const finished = all.filter(j => ['done', 'error'].includes(j.state)).length;
  wrap.append(h('div', { class: 'panel row' },
    h('label', { class: 'row' }, h('span', { class: 'muted' }, t('downloads.speedLimit')), speed, h('span', { class: 'small' }, 'KB/s (0 = ' + t('downloads.noLimit') + ')')),
    h('button', { type: 'button', class: 'sm focusable', onclick: () => act('updateSettings', { speedLimitKB: $('speedInput').value }) }, t('common.apply')),
    h('span', { class: 'grow' }),
    h('button', { type: 'button', class: 'sm focusable', disabled: !active, onclick: () => act('downloadPauseAll') }, icon('pause'), t('downloads.pauseAll')),
    h('button', { type: 'button', class: 'sm focusable', disabled: !paused, onclick: () => act('downloadResumeAll') }, icon('play'), t('downloads.resumeAll')),
    h('button', { type: 'button', class: 'sm focusable', disabled: !finished, onclick: () => act('downloadsClear') }, t('downloads.clearFinished'))));
  const order = { downloading: 0, queued: 1, paused: 2, error: 3, done: 4 };
  const jobs = all.slice().sort((a, b) => (order[a.state] ?? 9) - (order[b.state] ?? 9) || a.addedAt - b.addedAt);
  const queue = all.filter(j => j.state === 'queued').sort((a, b) => a.addedAt - b.addedAt);
  if (jobs.length) {
    const speedNow = jobs.reduce((a, j) => a + (j.state === 'downloading' ? (j.speed || 0) : 0), 0);
    const n = st => jobs.filter(j => j.state === st).length;
    wrap.append(h('div', { class: 'dl-summary' },
      h('span', null, h('i', { class: 'dot downloading' }), n('downloading') + ' ' + t('downloads.downloading')),
      h('span', null, h('i', { class: 'dot queued' }), n('queued') + ' ' + t('downloads.queued')),
      h('span', null, h('i', { class: 'dot paused' }), n('paused') + ' ' + t('downloads.paused')),
      n('done') ? h('span', null, h('i', { class: 'dot done' }), n('done') + ' ' + t('downloads.done')) : null,
      speedNow ? h('span', { class: 'dl-speed' }, fmtBytes(speedNow) + '/s') : null));
  }
  wrap.append(h('div', { class: 'section' },
    jobs.length ? h('div', null, jobs.map(j => jobRow(j, j.state === 'queued' ? queue.indexOf(j) + 1 : 0))) : emptyState('empty-downloads', t('downloads.none')),
    h('p', { class: 'small', style: 'margin-top:10px' }, t('downloads.queueNote'))));
  return wrap;
}
function updateDownloadBars() {
  if (ui.view !== 'downloads') return;
  const jobs = $('view').querySelectorAll('[data-job]');
  for (const el of jobs) {
    const j = state.downloads.find(x => x.id === el.dataset.job);
    if (!j) continue;
    const pct = j.total ? Math.min(100, Math.round(j.received / j.total * 100)) : 0;
    const bar = el.querySelector('.bar'); if (bar) bar.style.width = pct + '%';
    const amt = el.querySelector('.amt'); if (amt) amt.textContent = fmtBytes(j.received) + (j.total ? ' / ' + fmtBytes(j.total) + ' · ' + pct + '%' : '');
    const spd = el.querySelector('.spd'); if (spd) spd.textContent = fmtBytes(j.speed) + '/s';
  }
}

/* ---------- friends ---------- */
function personRow(p, mine) {
  const face = p.face || p.avatar || '';
  return h('div', { class: 'listrow' + (p.online ? ' online' : '') }, avatar(p.name, face, 'rowavatar'),
    h('div', { class: 'grow' }, h('b', null, p.name), h('span', { class: 'small' }, p.friends || p.addedYou ? (p.addedYou && !p.friends ? t('friends.addedYou') : p.online ? t('friends.online') : t('friends.friend')) : '')),
    mine ? h('button', { class: 'sm', type: 'button', onclick: () => openChat(p.name) }, t('friends.message')) : null,
    mine ? h('button', { class: 'sm', type: 'button', onclick: () => act('unfriend', { name: p.name }) }, t('friends.remove')) : h('button', { class: 'sm main', type: 'button', onclick: async () => { await act('friend', { name: p.name }); if (ui.friendQuery) act('search', { q: ui.friendQuery }); } }, p.friends ? t('common.added') : t('friends.add')));
}
function guestPanel(text) {
  return h('div', { class: 'panel guestpanel' },
    h('p', null, text),
    h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'main focusable', type: 'button', onclick: () => act('updateSettings', { guest: false }) }, t('sign.in'))));
}
function viewFriends() {
  const wrap = h('div');
  wrap.append(h('div', { class: 'pagehead' }, h('div', null, h('h1', null, t('friends.title')), h('p', null, t('friends.subtitle')))));
  if (!state.account) { wrap.append(guestPanel(t('guest.signInHint'))); return wrap; }
  const search = h('input', { type: 'search', placeholder: t('friends.search'), 'aria-label': t('friends.search'), value: ui.friendQuery || '', oninput: e => { ui.friendQuery = e.target.value; clearTimeout(typingTimer); typingTimer = setTimeout(() => { if ((ui.friendQuery || '').trim().length >= 2) act('search', { q: ui.friendQuery }); }, 300); } });
  wrap.append(h('form', { class: 'panel row', onsubmit: e => { e.preventDefault(); act('search', { q: ui.friendQuery || '' }); } }, search, h('button', { class: 'main', type: 'submit' }, t('friends.searchBtn'))));
  if (state.found) wrap.append(h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, t('friends.results'))), state.found.length ? h('div', { class: 'panel' }, state.found.map(p => personRow(p, false))) : emptyState('empty-search', t('friends.nobody'))));
  wrap.append(h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, t('friends.yourFriends', { n: state.people.length }))),
    state.people.length ? h('div', { class: 'panel' }, state.people.map(p => personRow(p, true))) : emptyState('empty-friends', state.online ? t('friends.none') : t('friends.offline'))));
  return wrap;
}
function openChat(name) {
  $('chatNote').textContent = '';
  $('chatText').value = '';
  $('chat').showModal();
  act('openChat', { name });
}
let drawnChat = '';
function drawChat() {
  if (!$('chat').open || !state) return;
  const talk = state.chat;
  if ((state.chatWith || '') !== $('chatName').textContent) { $('chatName').textContent = state.chatWith || ''; $('chatFace').replaceChildren(avatar(state.chatWith || '', state.people.find(p => p.name === state.chatWith)?.face || '')); drawnChat = ''; }
  const key = JSON.stringify(talk);
  if (key === drawnChat) return;
  drawnChat = key;
  const list = $('messages');
  list.replaceChildren(...(!talk ? [h('li', { class: 'empty' }, t('common.loading'))] : talk.messages.length ? talk.messages.map(m => h('li', { class: m.mine ? 'mine' : '' }, h('p', null, m.text), h('small', null, new Date(m.at * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })))) : [h('li', { class: 'empty' }, t('friends.noMessages'))]));
  list.scrollTop = list.scrollHeight;
}

/* ---------- profile ---------- */
function unlockDefs(id) { return UNLOCKS[id] || UNLOCKS._default; }
function unlockedMap() { return state.account?.unlocked || {}; }
function autoUnlock() {
  if (!state.account) return;
  const um = unlockedMap();
  for (const g of state.games) {
    if (g.kind === 'upcoming') continue;
    const defs = unlockDefs(g.id);
    for (const d of defs) {
      if (g.seconds >= d.minutes * 60 && !(um[g.id] || []).includes(d.id) && !rooted.has(g.id + '/' + d.id)) {
        rooted.add(g.id + '/' + d.id);
        bridge.do('unlock', { game: g.id, item: d.id }).catch(() => {});
      }
    }
  }
}
function unlockCard(g, d, unlocked) {
  const equipped = state.account.equipped || {};
  const inUse = equipped[g.id] === d.id || (d.type === 'background' && state.account.background === d.id);
  const preview = d.type === 'avatar' ? h('span', { class: 'avpreview ' + (d.cls || '') }, d.label.split(' ').map(w => w[0]).slice(0, 2).join('')) : h('div', { class: 'bgpreview ' + (d.cls || '') });
  const btag = unlocked ? h('button', { class: 'sm ' + (inUse ? '' : 'main'), type: 'button', disabled: inUse, onclick: async () => {
      const eq = { ...(state.account.equipped || {}) };
      if (d.type === 'avatar') { eq[g.id] = d.id; await act('setProfile', { equipped: eq }); }
      else await act('setProfile', { background: d.id });
    } }, inUse ? t('profile.inUse') : t('profile.use')) : h('span', { class: 'badge dim' }, icon('lock'), t('profile.locked'));
  return h('div', { class: 'unlockcard' + (unlocked ? '' : ' locked') }, preview,
    h('div', null, h('b', null, d.label), h('div', { class: 'small' }, unlocked ? t('profile.unlocked') : t('profile.unlockAt', { min: d.minutes }))),
    btag);
}
function viewProfile() {
  if (!state.account) {
    const wrap = h('div');
    wrap.append(h('div', { class: 'pagehead' }, h('div', null, h('h1', null, t('profile.title')), h('p', null, t('profile.subtitle')))), guestPanel(t('guest.signInHint')));
    return wrap;
  }
  autoUnlock();
  const wrap = h('div');
  const bgCls = state.account.background ? ' bg-' + state.account.background : '';
  const bio = h('textarea', { maxlength: '300', placeholder: t('profile.bioPlaceholder'), id: 'bioInput' }, state.account.bio || '');
  const header = h('div', { class: 'panel' + bgCls, style: state.account.background ? 'has-bg' : '' },
    h('div', { class: 'profilehead' },
      avatar(state.account.name, state.account.face, 'xl'),
      h('div', { class: 'col', style: 'flex:1;min-width:220px' },
        h('div', { class: 'row' }, h('h1', { style: 'font-size:28px;color:var(--heading)' }, state.account.name), state.account.owner ? h('span', { class: 'badge brass' }, t('profile.owner')) : null),
        bio,
        h('div', { class: 'row' },
          h('button', { class: 'main sm focusable', type: 'button', onclick: () => act('setProfile', { bio: $('bioInput').value }) }, t('profile.saveBio')),
          h('button', { class: 'sm', type: 'button', onclick: () => act('choosePicture') }, t('profile.choosePicture')),
          state.account.face ? h('button', { class: 'sm', type: 'button', onclick: () => act('removePicture') }, t('profile.removePicture')) : null))));
  const totalSec = state.games.reduce((a, g) => a + (g.seconds || 0), 0);
  const unlockedCount = state.games.reduce((a, g) => a + (((state.account.unlocked || {})[g.id]) || []).length, 0);
  const stats = h('div', { class: 'profile-stats' },
    h('span', { class: 'stat', title: t('nav.library') }, icon('library'), h('b', null, String(state.games.length))),
    h('span', { class: 'stat', title: t('profile.unlocksTitle') }, icon('trophy'), h('b', null, String(unlockedCount))),
    h('span', { class: 'stat', title: t('profile.hoursTitle') }, icon('clock'), h('b', null, fmtTime(totalSec) || '0')));
  wrap.append(h('div', { class: 'pagehead' }, h('div', null, h('h1', null, t('profile.title')), h('p', null, t('profile.subtitle')))), header, stats);
  // unlocks
  const um = unlockedMap();
  const flagshipIds = ['jerusalem', 'age-of-sail'];
  const others = state.games.filter(g => !flagshipIds.includes(g.id) && g.kind !== 'upcoming' && g.seconds > 0 && g.source !== 'steam').slice(0, 8);
  const sections = [...flagshipIds.map(id => state.games.find(g => g.id === id)).filter(Boolean), ...others];
  const ugrid = h('div', { class: 'section' });
  for (const g of sections) {
    const defs = unlockDefs(g.id);
    const have = um[g.id] || [];
    const rows = h('div', { class: 'unlockgrid' });
    for (const d of defs) {
      const unlocked = g.seconds >= d.minutes * 60 || have.includes(d.id);
      rows.append(unlockCard(g, d, unlocked));
    }
    ugrid.append(h('div', { class: 'section-head' }, h('h2', null, g.name), h('span', { class: 'small' }, t('profile.playedSoFar', { time: fmtTime(g.seconds) || '0 min' }))), rows);
  }
  wrap.append(h('div', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, t('profile.unlocksTitle'))), h('p', { class: 'small', style: 'margin-bottom:10px' }, t('profile.unlocksHint')), sections.length ? ugrid : emptyState('empty-library', t('profile.noUnlocks'))));
  // hours
  const rows = state.games.filter(g => g.seconds >= 60).sort((a, b) => b.seconds - a.seconds).map(g => h('div', { class: 'listrow' }, h('div', { class: 'grow' }, h('b', null, g.name)), h('span', { class: 'muted' }, fmtTime(g.seconds))));
  wrap.append(h('div', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, t('profile.hoursTitle'))), rows.length ? h('div', { class: 'panel' }, rows) : emptyState('empty-library', t('profile.noHours'))));
  return wrap;
}

/* ---------- settings ---------- */
function checkRow(id, label, checked, onchange, disabled) {
  const input = h('input', { type: 'checkbox', id, checked, disabled, onchange: e => onchange(e.target.checked) });
  return h('label', { class: 'check' }, input, h('span', null, label));
}
let serverStatus = { key: '', kind: '' };
function connectionPanel() {
  const srv = state.server || { address: '', defaultAddress: '', custom: false, publicDefault: false };
  const input = h('input', { type: 'text', id: 'setServer', value: srv.address || '', placeholder: srv.defaultAddress || '', dir: 'ltr', autocomplete: 'off', spellcheck: 'false' });
  const statusText = () => serverStatus.key ? t(serverStatus.key) : '';
  const status = h('p', { id: 'serverStatus', class: 'small', role: 'status', style: 'margin-top:6px;color:' + (serverStatus.kind === 'good' ? 'var(--good)' : serverStatus.kind === 'bad' ? 'var(--bad)' : 'var(--muted)') }, statusText());
  const setStatus = (key, kind) => { serverStatus = { key: key || '', kind: kind || '' }; status.textContent = statusText(); status.style.color = kind === 'good' ? 'var(--good)' : kind === 'bad' ? 'var(--bad)' : 'var(--muted)'; };
  const afterSave = async r => {
    if (!r || r.errorKey) { setStatus((r && r.errorKey) || 'settings.serverInvalid', 'bad'); return; }
    serverStatus = { key: '', kind: '' };
    let next = null; try { next = await bridge.do('state', {}); } catch { next = null; }
    if (next) { state = next; draw(true); }
    if (!r.changed) showToast(t('settings.serverSaved'));
    if ($('serverDialog')?.open) $('serverDialog').close();
    $('serverDialogBody').replaceChildren();
  };
  const testBtn = h('button', { class: 'sm focusable', type: 'button', id: 'testServer', onclick: async () => {
    testBtn.disabled = true; setStatus('settings.serverTesting', 'muted');
    let r = null; try { r = await bridge.do('testServer', { address: input.value }); } catch { r = null; }
    testBtn.disabled = false;
    if (!r) return setStatus('settings.serverOffline', 'bad');
    if (r.status === 'connected') setStatus('settings.serverConnected', 'good');
    else if (r.status === 'offline') setStatus('settings.serverOffline', 'bad');
    else setStatus(r.messageKey || 'settings.serverWrong', 'bad');
  } }, t('settings.serverTest'));
  const saveBtn = h('button', { class: 'sm main focusable', type: 'button', id: 'saveServer', onclick: async () => {
    let r = null; try { r = await bridge.do('setServer', { address: input.value }); } catch { r = null; }
    await afterSave(r);
  } }, t('settings.serverSave'));
  const resetBtn = srv.custom ? h('button', { class: 'sm focusable', type: 'button', id: 'resetServer', onclick: async () => {
    input.value = srv.defaultAddress || '';
    let r = null; try { r = await bridge.do('setServer', { address: '' }); } catch { r = null; }
    await afterSave(r);
  } }, t('settings.serverReset')) : null;
  return h('div', { class: 'panel serverpanel' },
    h('h3', null, t('settings.connectionTitle')),
    h('p', { class: 'small' }, t('settings.serverNow'), ' ', h('code', { class: 'pathline', style: 'display:inline;margin:0', dir: 'ltr' }, srv.address || '')),
    h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'badge ' + (srv.custom ? 'brass' : 'dim') }, srv.custom ? t('settings.serverCustom') : t('settings.serverDefault'))),
    h('label', { class: 'field', style: 'margin-top:8px' }, h('span', null, t('settings.serverAddress')), input),
    h('div', { class: 'row', style: 'margin-top:8px' }, testBtn, saveBtn, resetBtn),
    status,
    h('p', { class: 'small muted', style: 'margin-top:6px' }, t('settings.serverDefaultHint')));
}

function viewSettings() {
  const s = state.settings, b = state.biometric || {}, o = state.overlay || {};
  const wrap = h('div');
  wrap.append(h('div', { class: 'pagehead' }, h('div', null, h('h1', null, t('nav.settings')), h('p', null, t('settings.subtitle')))));
  const sec = title => h('h2', { class: 'setsec' }, title);
  const langSel = h('select', { id: 'setLang', onchange: async e => { await act('updateSettings', { language: e.target.value }); await applyLanguage(); } });
  fillLangSelect(langSel);
  const acct = state.account || {};
  wrap.append(sec(t('settings.secAccount')), h('div', { class: 'settings-grid' },
    state.account ? h('div', { class: 'panel' },
      h('div', { class: 'row', style: 'gap:12px;align-items:center' },
        avatar(acct.name, acct.face, 'xl'),
        h('div', { class: 'grow', style: 'min-width:0' },
          h('b', { style: 'color:var(--heading);font-size:15px' }, acct.name + (acct.owner ? ' · ' + t('profile.owner') : '')),
          h('div', { class: 'small' }, t('settings.aboutLine', { v: state.version }))),
        h('button', { class: 'focusable', type: 'button', onclick: async () => { await act('signOut'); let next = null; try { next = await bridge.do('state', {}); } catch { next = null; } if (next) { state = next; draw(true); } } }, t('settings.signOut'))))
      : h('div', { class: 'panel' },
        h('div', { class: 'row', style: 'gap:12px;align-items:center' },
          avatar('G', '', 'xl'),
          h('div', { class: 'grow', style: 'min-width:0' },
            h('b', { style: 'color:var(--heading);font-size:15px' }, t('guest.name')),
            h('div', { class: 'small' }, t('guest.signInHint'))),
          h('button', { class: 'main focusable', type: 'button', onclick: () => act('updateSettings', { guest: false }) }, t('sign.in')))),
    h('div', { class: 'panel' }, h('h3', null, t('settings.offline')),
      checkRow('setOffline', t('settings.offlineLabel'), !!s.offline, on => act('updateSettings', { offline: on })),
      h('p', { class: 'small', style: 'margin-top:6px' }, t('settings.offlineHint'))),
    h('div', { class: 'panel' }, h('h3', null, t('settings.biometrics')),
      h('p', { class: 'small' }, b.available ? t('settings.bioAvailable', { label: b.label }) : t('settings.bioUnavailable', { label: b.label || t('settings.biometrics') })),
      checkRow('setBio', t('settings.bioSignIn', { label: b.label || '' }), !!b.enabled, on => act('enableBiometric', { on }), !b.available),
      checkRow('setBioConfirm', t('settings.bioConfirm'), !!b.confirm, on => act('updateSettings', { biometricConfirm: on }), !b.available || !b.enabled),
      h('p', { class: 'small', style: 'margin-top:6px' }, t('settings.bioPrivacy')))));
  wrap.append(sec(t('settings.secConnection')), h('div', { class: 'settings-grid' }, connectionPanel()));
  const speeds = [0, 256, 512, 1024, 2048, 5120, 10240];
  const curSpeed = Number(state.speedLimitKB ?? s.speedLimitKB ?? 0);
  if (!speeds.includes(curSpeed)) speeds.push(curSpeed);
  speeds.sort((x, y) => x - y);
  const speedSel = h('select', { id: 'setSpeed', onchange: e => act('updateSettings', { speedLimitKB: Number(e.target.value) }) },
    ...speeds.map(kb => h('option', { value: String(kb), selected: kb === curSpeed }, kb ? (kb >= 1024 ? (kb / 1024) + ' MB/s' : kb + ' KB/s') : t('downloads.noLimit'))));
  wrap.append(sec(t('settings.secDownloads')), h('div', { class: 'settings-grid' },
    h('div', { class: 'panel' },
      h('label', { class: 'inline' }, h('span', null, t('downloads.speedLimit')), speedSel),
      h('p', { class: 'small', style: 'margin-top:6px' }, t('downloads.queueNote'))),
    h('div', { class: 'panel' }, h('div', { class: 'row' }, h('h3', null, t('storage.installFolder')), h('span', { class: 'badge ' + (s.installDir ? 'brass' : 'dim') }, s.installDir ? t('storage.installFolder') : t('storage.installFolderDefault'))),
      h('code', { class: 'pathline' }, s.installDir || s.defaultGamesDir || ''),
      h('p', { class: 'small muted', style: 'margin-top:6px' }, t('storage.installFolderHint')),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('button', { class: 'sm main focusable', type: 'button', onclick: async () => {
          let r = null; try { r = await bridge.do('chooseInstallDir', {}); } catch { r = null; }
          if (r && r.errorKey) { showToast(t(r.errorKey)); return; }
          if (r && r.dir) { let next = null; try { next = await bridge.do('state', {}); } catch { next = null; } if (next) { state = next; draw(true); } showToast(r.dir); }
        } }, t('storage.change')),
        s.installDir ? h('button', { class: 'sm focusable', type: 'button', onclick: async () => { await act('updateSettings', { installDir: '' }); ui.storage = null; } }, t('storage.resetFolder')) : null))));
  wrap.append(sec(t('settings.overlay')), h('div', { class: 'settings-grid' },
    h('div', { class: 'panel' },
      checkRow('setOverlay', t('settings.overlayEnable'), !!s.overlay, on => act('updateSettings', { overlay: on })),
      checkRow('setOverlaySafe', t('settings.overlaySafe'), !!o.safeMode, on => act('updateSettings', { overlaySafe: on })),
      h('p', { class: 'small', style: 'margin-top:6px' }, t('settings.overlayHint', { keys: (state.platform === 'darwin' ? '⌘⇧O' : 'Ctrl+Shift+O') })),
      h('p', { class: 'small' }, t('settings.overlaySafeHint')),
      h('p', { class: 'small' }, t('settings.overlayLimits')),
      s.overlay && o.shortcutOk === false ? h('p', { class: 'small', style: 'color:var(--warn)' }, t('settings.overlayShortcutBusy')) : null,
      h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'sm', type: 'button', disabled: !s.overlay, onclick: () => act('overlay') }, t('settings.overlayOpen'))))));
  wrap.append(sec(t('settings.language')), h('div', { class: 'settings-grid' },
    h('div', { class: 'panel' },
      h('label', { class: 'inline' }, h('span', null, t('settings.languageHint')), langSel),
      h('p', { class: 'small', style: 'margin-top:6px' }, t('settings.rtlNote')),
      lang() === 'mc' ? h('p', { class: 'small', style: 'margin-top:4px;color:var(--gold)' }, t('lang.mcBest')) : null)));
  wrap.append(sec(t('settings.secController')), h('div', { class: 'settings-grid' },
    h('div', { class: 'panel' },
      h('p', { class: 'small' }, t('settings.keyboard', { layout: state.keyboard?.label || 'us', source: state.keyboard?.source || '' })),
      h('p', { class: 'small' }, t('settings.controller')),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'sm main', type: 'button', onclick: () => toggleBig() }, icon('tv'), t('nav.big'))))));
  wrap.append(sec(t('settings.about')), h('div', { class: 'settings-grid' },
    h('div', { class: 'panel' }, h('h3', null, t('settings.updates')),
      h('p', { class: 'small' }, t('settings.version', { v: state.version }) + ' · ' + t('settings.platform', { p: state.platform + ' ' + state.system })),
      h('div', { class: 'row', style: 'margin-top:8px' },
        state.update?.version ? h('button', { class: 'main sm', type: 'button', disabled: state.update.busy, onclick: () => act('takeUpdate') }, t('settings.updateTo', { v: state.update.version })) : h('button', { class: 'sm', type: 'button', onclick: () => act('checkUpdate') }, t('settings.checkUpdates')),
        h('button', { class: 'sm', type: 'button', onclick: () => act('rollbackLauncher') }, t('settings.rollbackLauncher'))),
      state.release ? (() => {
        const rel = state.release, rd = state.releaseDownload || {};
        const osName = state.platform === 'win32' ? 'Windows' : state.platform === 'darwin' ? 'Mac' : state.platform === 'linux' ? 'Linux' : state.platform;
        return h('div', { class: 'relbox', 'data-release': rel.version },
          h('div', { class: 'row', style: 'margin-top:10px' }, h('span', { class: 'badge brass' }, t('update.available', { v: rel.version })), rel.publishedAt ? h('span', { class: 'small muted' }, new Date(rel.publishedAt).toLocaleDateString()) : null),
          rel.asset ? h('p', { class: 'small', style: 'margin-top:6px' }, t('update.fileFor', { name: rel.asset.name, size: fmtBytes(rel.asset.size) })) : h('p', { class: 'small', style: 'margin-top:6px;color:var(--warn)' }, t('update.noFile')),
          h('div', { class: 'row', style: 'margin-top:8px' },
            h('button', { class: 'main sm focusable', type: 'button', onclick: openReleaseNotes }, icon('update'), t('update.whatsNew')),
            rel.asset ? (rd.verified && rd.path ? h('button', { class: 'sm main focusable', type: 'button', onclick: () => act('openReleaseFile') }, icon('external'), t('update.openFile')) : h('button', { class: 'sm focusable', type: 'button', disabled: !!rd.busy, onclick: () => act('downloadRelease') }, rd.busy ? t('update.downloading') + (rd.total ? ' ' + Math.round(100 * rd.bytes / rd.total) + '%' : '') : t('update.downloadFor', { os: osName }))) : null),
          rd.verified && rd.path ? h('p', { class: 'small', style: 'margin-top:6px;color:var(--good)' }, t('update.verified', { hash: String(rd.sha256 || '').slice(0, 12) })) : null,
          rd.error ? h('p', { class: 'small', style: 'margin-top:6px;color:var(--bad)' }, rd.error) : null,
          h('p', { class: 'small muted', style: 'margin-top:6px' }, t('update.installHint')));
      })() : null),
    h('div', { class: 'panel' }, h('h3', null, t('app.studio')),
      h('p', null, t('settings.aboutLine', { v: state.version })),
      h('p', { class: 'small', style: 'margin-top:4px' }, t('settings.aboutText')),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('a', { class: 'small', href: 'https://github.com/cadetman11/oasis', target: '_blank', rel: 'noopener' }, 'github.com/cadetman11/oasis'),
        h('button', { class: 'sm', type: 'button', onclick: async () => { const r = await bridge.do('log', {}); showLog(t('settings.logTitle'), r?.log || ''); } }, t('settings.showLog'))))));
  return wrap;
}
function showLog(title, text) { $('logTitle').textContent = title; $('logText').textContent = text || ''; $('logDialog').showModal(); }
$('logClose').onclick = () => $('logDialog').close();
$('logCopy').onclick = async () => { if (window.oasis?.copy) await window.oasis.copy($('logText').textContent); else try { await navigator.clipboard.writeText($('logText').textContent); } catch { /* ignore */ } $('logCopy').textContent = t('crash.copied'); showToast(t('crash.copied')); setTimeout(() => { $('logCopy').textContent = t('crash.copy'); }, 1500); };

/* ---------- chat wiring ---------- */
$('chatClose').onclick = () => $('chat').close();
$('chat').addEventListener('close', () => { drawnChat = ''; act('closeChat'); });
$('chatForm').onsubmit = async e => {
  e.preventDefault();
  const text = $('chatText').value.trim();
  if (!text) return;
  $('chatText').value = '';
  const r = await act('send', { text });
  if (r?.error) { $('chatNote').textContent = r.error; if (!$('chatText').value) $('chatText').value = text; }
};

/* ---------- what's new ---------- */
function maybeWhatsNew() {
  if ($('welcome')?.open) return;
  const list = state.whatsNew || [];
  const key = JSON.stringify(list.map(e => e.version));
  if (!list.length || key === whatsShownKey) return;
  whatsShownKey = key;
  releaseNotesOpen = false;
  syncWhatsHeader();
  $('whatsBody').replaceChildren(...list.map(e => h('div', { class: 'entry' }, h('h3', null, e.title + ' · ' + e.version), h('p', { class: 'small' }, e.date || ''), h('ul', null, (e.changes || []).map(c => h('li', null, c))))));
  if (!$('whatsNew').open) $('whatsNew').showModal();
}
let releaseNotesOpen = false;
function syncWhatsHeader() {
  $('whatsTitle').textContent = releaseNotesOpen && state?.release ? t('update.whatsNewTitle', { v: state.release.version }) : t('whats.title');
  $('whatsClose').textContent = releaseNotesOpen ? t('common.close') : t('common.continue');
}
/* Release notes come from the GitHub release body as written. Nothing is added or changed. */
function openReleaseNotes() {
  const rel = state.release;
  if (!rel) return;
  releaseNotesOpen = true;
  syncWhatsHeader();
  const body = h('div', { class: 'entry relnotes' },
    h('p', { class: 'small muted' }, t('update.notesSource', { name: rel.name || rel.version })),
    h('pre', { class: 'release-notes', tabindex: '0' }, rel.notes && rel.notes.trim() ? rel.notes : t('update.noNotes')),
    rel.url ? h('p', { class: 'small', style: 'margin-top:6px' }, h('a', { href: rel.url, target: '_blank', rel: 'noopener' }, t('update.openReleasePage'))) : null);
  $('whatsBody').replaceChildren(body);
  if (!$('whatsNew').open) $('whatsNew').showModal();
}
$('whatsClose').onclick = () => {
  $('whatsNew').close();
  if (releaseNotesOpen) { releaseNotesOpen = false; syncWhatsHeader(); }
  else act('dismissWhatsNew');
};
$('shotClose').onclick = () => $('shotDialog').close();

/* ---------- big picture / controller ---------- */
const BIG_TABS = ['home', 'library', 'store', 'downloads'];
const bigKbd = label => h('span', { class: 'kbd' }, label);
function ensureBigBars() {
  let bar = document.querySelector('.bigbar'), hint = document.querySelector('.bighint');
  if (!bigMode) { bar?.remove(); hint?.remove(); return; }
  if (!bar) {
    bar = h('div', { class: 'bigbar' },
      h('span', { class: 'brand' }, h('img', { src: 'art/caravan-logo.png', alt: '' }), 'Oasis'),
      h('span', { class: 'shoulder' }, bigKbd('LB')),
      h('div', { class: 'bigtabs' }, ...BIG_TABS.map(id => h('button', { class: 'bigtab focusable', type: 'button', 'data-tab': id, onclick: () => navTo(id) }, icon(id === 'home' ? 'home' : id === 'library' ? 'library' : id === 'store' ? 'store' : 'download'), h('span', null, t('nav.' + id))))),
      h('span', { class: 'shoulder' }, bigKbd('RB')),
      h('span', { class: 'spacer' }),
      h('button', { class: 'sm focusable', type: 'button', onclick: () => toggleBig() }, icon('x'), t('big.exit')));
    hint = h('div', { class: 'bighint' },
      h('span', { class: 'hint' }, bigKbd('✥'), t('big.hintMove')),
      h('span', { class: 'hint' }, bigKbd('A'), t('big.hintSelect')),
      h('span', { class: 'hint' }, bigKbd('B'), t('big.hintBack')));
    document.body.append(bar, hint);
  }
  bar.querySelectorAll('.bigtab').forEach(b => {
    const on = b.dataset.tab === ui.view || (b.dataset.tab === 'store' && ui.view === 'storeDetail') || (b.dataset.tab === 'library' && ui.view === 'game');
    b.classList.toggle('on', on);
  });
}
function toggleBig() {
  bigMode = !bigMode;
  document.body.classList.toggle('big', bigMode);
  if (bigMode && !BIG_TABS.includes(ui.view)) ui.view = 'home';
  ensureBigBars(); draw(true);
  setTimeout(focusFirst, 60);
}
function bigTab(dir) {
  if (!bigMode) return;
  const cur = BIG_TABS.includes(ui.view) ? ui.view : (ui.view === 'storeDetail' ? 'store' : ui.view === 'game' ? 'library' : 'home');
  const i = BIG_TABS.indexOf(cur);
  navTo(BIG_TABS[(i + dir + BIG_TABS.length) % BIG_TABS.length]);
}
function focusables() { return [...document.querySelectorAll('#view .focusable, .bigbar .focusable, #nav .focusable')].filter(el => !el.disabled && el.offsetParent !== null); }
function focusFirst() { const f = focusables(); if (f.length && !document.activeElement?.closest('#view')) f[0].focus(); }
function moveFocusDir(dx, dy) {
  const list = focusables();
  if (!list.length) return;
  const cur = document.activeElement;
  if (!list.includes(cur)) { list[0].focus(); return; }
  const r = cur.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of list) {
    if (el === cur) continue;
    const b = el.getBoundingClientRect();
    const ddx = (b.left + b.width / 2) - cx, ddy = (b.top + b.height / 2) - cy;
    const along = ddx * dx + ddy * dy;
    if (along <= 6) continue;
    const perp = Math.abs(ddx * dy) + Math.abs(ddy * dx);
    const score = Math.hypot(ddx, ddy) + perp * 2.4;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  if (best) { best.focus({ preventScroll: true }); best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); }
}
function bigBack() {
  const dlg = document.querySelector('dialog[open]');
  if (dlg) {
    if (dlg.id === 'whatsNew') { dlg.close(); if (releaseNotesOpen) { releaseNotesOpen = false; syncWhatsHeader(); } else act('dismissWhatsNew'); }
    else if (dlg.id === 'prompt') closePrompt(null);
    else dlg.close();
    return;
  }
  if (ui.view === 'storeDetail') { ui.view = 'store'; draw(true); setTimeout(() => focusFirst(), 40); return; }
  if (ui.view === 'game') { ui.view = 'library'; draw(true); setTimeout(() => focusFirst(), 40); return; }
  if (ui.view === 'search') { ui.view = 'home'; draw(true); setTimeout(() => focusFirst(), 40); return; }
  if (ui.view !== 'home') { ui.view = 'home'; draw(true); setTimeout(() => focusFirst(), 40); }
  else toggleBig();
}
function gamepadTick() {
  if (!bigMode || typeof navigator.getGamepads !== 'function') return;
  const pads = navigator.getGamepads();
  const pad = [...pads].find(p => p && p.connected);
  if (!pad) { padPrev = []; return; }
  const pressed = i => !!(pad.buttons[i] && pad.buttons[i].pressed);
  const ax = pad.axes[0] || 0, ay = pad.axes[1] || 0;
  const stateNow = [pressed(12), pressed(13), pressed(14), pressed(15), pressed(0), pressed(1), pressed(4), pressed(5), ax < -0.6, ax > 0.6, ay < -0.6, ay > 0.6];
  const edge = i => stateNow[i] && !padPrev[i];
  if (edge(0)) moveFocusDir(0, -1);
  if (edge(1)) moveFocusDir(0, 1);
  if (edge(2)) moveFocusDir(-1, 0);
  if (edge(3)) moveFocusDir(1, 0);
  if (edge(8) || edge(10)) moveFocusDir(-1, 0);
  if (edge(9) || edge(11)) moveFocusDir(1, 0);
  if (edge(6)) bigTab(-1);
  if (edge(7)) bigTab(1);
  if (edge(4)) { const a = document.activeElement; if (a && a.click) a.click(); }
  if (edge(5)) bigBack();
  padPrev = stateNow;
}
setInterval(gamepadTick, 90);
document.addEventListener('keydown', e => {
  if (!bigMode) return;
  if (document.querySelector('dialog[open]')) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  const k = e.key;
  if (k === 'ArrowRight') { e.preventDefault(); moveFocusDir(1, 0); }
  else if (k === 'ArrowLeft') { e.preventDefault(); moveFocusDir(-1, 0); }
  else if (k === 'ArrowDown') { e.preventDefault(); moveFocusDir(0, 1); }
  else if (k === 'ArrowUp') { e.preventDefault(); moveFocusDir(0, -1); }
  else if (k === 'q' || k === 'Q' || k === 'PageUp') { e.preventDefault(); bigTab(-1); }
  else if (k === 'e' || k === 'E' || k === 'PageDown') { e.preventDefault(); bigTab(1); }
  else if (k === 'Escape' || k === 'Backspace') { e.preventDefault(); bigBack(); }
});
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || String(e.key).toLowerCase() !== 'k') return;
  if (!state || (!state.account && !state.settings.guest)) return;
  e.preventDefault();
  const input = $('globalSearch');
  if (ui.view === 'search' && input) { input.focus(); input.select(); }
  else openQuickSearch();
});
window.addEventListener('error', e => { try { bridge.do('reportError', { message: String(e.message || e.error), stack: (e.error && e.error.stack) || '' }); } catch { /* ignore */ } });
window.addEventListener('unhandledrejection', e => { try { bridge.do('reportError', { message: 'Promise: ' + String(e.reason?.message || e.reason), stack: e.reason?.stack || '' }); } catch { /* ignore */ } });

/* ---------- language switching ---------- */
async function applyLanguage() {
  const code = lang();
  await loadStrings(code);
  LANG = code;
  const st = $('doorLang'); if (st && st.offsetParent !== null) fillLangSelect(st);
  const wl = $('welcomeLang'); if (wl && $('welcome')?.open) fillLangSelect(wl);
  applyStatic(); if (state?.account || state?.settings?.guest) drawShell(); draw(true);
  if ($('welcome')?.open) updateWelcomeLabel();
}

/* ---------- first-run welcome ---------- */
let welcomeStep = 1;
function updateWelcomeLabel() { $('welcomeStepLabel').textContent = t('welcome.step', { n: welcomeStep }); }
function showWelcomeStep(n) {
  welcomeStep = Math.max(1, Math.min(4, n));
  for (const el of document.querySelectorAll('#welcome .wstep')) el.hidden = Number(el.dataset.step) !== welcomeStep;
  $('welcomeBack').hidden = welcomeStep === 1;
  $('welcomeNext').hidden = welcomeStep === 4;
  $('welcomeStart').hidden = welcomeStep !== 4;
  updateWelcomeLabel();
  const first = document.querySelector('#welcome .wstep:not([hidden]) button, #welcome .wstep:not([hidden]) select');
  if (first) setTimeout(() => first.focus(), 30);
}
function openWelcome() {
  if (!state || state.settings.welcomeDone || state.account || state.settings.guest) return;
  applyStatic();
  fillLangSelect($('welcomeLang'));
  $('welcomeScanNote').textContent = '';
  showWelcomeStep(1);
  if (!$('welcome').open) $('welcome').showModal();
}
function closeWelcome() { if ($('welcome').open) $('welcome').close(); }
async function finishWelcome(extra = {}) {
  closeWelcome();
  await act('updateSettings', { welcomeDone: true, ...extra });
}
$('welcomeLang').onchange = async () => { await act('updateSettings', { language: $('welcomeLang').value }); await applyLanguage(); };
$('welcomeNext').onclick = () => showWelcomeStep(welcomeStep + 1);
$('welcomeBack').onclick = () => showWelcomeStep(welcomeStep - 1);
$('welcomeSkip').onclick = () => { finishWelcome(); };
$('welcomeSignIn').onclick = () => { finishWelcome({ guest: false }); };
$('welcomeOffline').onclick = () => { finishWelcome({ guest: true, offline: true }); };
$('welcomeScan').onclick = async () => {
  $('welcomeScan').disabled = true;
  $('welcomeScanNote').textContent = t('library.scanning');
  await act('scan');
  $('welcomeScan').disabled = false;
  const n = state?.scan?.results?.length || 0;
  $('welcomeScanNote').textContent = t('welcome.scanDone', { n });
};
$('welcomeStart').onclick = () => { finishWelcome(); };
$('welcome').addEventListener('cancel', e => { e.preventDefault(); finishWelcome(); });

/* ---------- start ---------- */
for (const dlg of document.querySelectorAll('dialog')) {
  dlg.addEventListener('close', () => {
    if (document.activeElement && document.activeElement !== document.body) return;
    setTimeout(() => focusFirst(), 30);
  });
}
$('me').onclick = () => { ui.view = state?.account ? 'profile' : 'settings'; draw(true); setTimeout(() => focusFirst(), 40); };
bridge.watch(next => { if (!next) return; const changedLang = (next.settings?.language || '') !== (state?.settings?.language || ''); state = next; if (next.error || next.said) { note = next.error || next.said; noteKind = next.error ? 'error' : ''; shownNote = note; } if (changedLang) { loadStrings(lang()).then(() => { applyStatic(); drawShell(); draw(true); }); } else draw(); });
(async () => {
  try { EN = (await window.oasis.i18n('en')) || {}; } catch { EN = {}; }
  STR = EN;
  let first = null;
  try { first = await bridge.do('state', {}); } catch { first = null; }
  if (first) {
    state = first;
    await loadStrings(lang());
    applyStatic();
    draw(true);
    if (note) $('doorNote').textContent = note;
    if (!state.settings.welcomeDone && !state.account && !state.settings.guest) openWelcome();
    setInterval(() => { if (state && (state.account || state.settings.guest)) draw(); }, 1500);
  } else {
    // Never leave a blank window: show the sign-in door with a plain message.
    $('door').hidden = false;
    $('shell').hidden = true;
    $('doorNote').textContent = genericError();
  }
})().catch(() => {
  $('door').hidden = false;
  $('shell').hidden = true;
  $('doorNote').textContent = genericError();
});
