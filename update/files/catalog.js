'use strict';
/* The Oasis store catalogue: store/games.json plus the art and licence files beside it. */
const fs = require('fs');
const path = require('path');

function storeDir() {
  const tries = [process.env.OASIS_STORE_DIR, path.join(__dirname, 'store'), path.join(__dirname, '..', 'store'),
    process.resourcesPath ? path.join(process.resourcesPath, 'app', 'store') : ''].filter(Boolean);
  return tries.find(d => fs.existsSync(path.join(d, 'games.json'))) || path.join(__dirname, '..', 'store');
}
let cache = null;
const STORE_LANGS = ['en', 'pt', 'ar', 'he', 'es', 'ru', 'zh', 'ja', 'it', 'mc', 'de'];
const locCache = {};
function loc(lang) {
  const code = STORE_LANGS.includes(lang) ? lang : 'en';
  if (locCache[code]) return locCache[code];
  try { return (locCache[code] = JSON.parse(fs.readFileSync(path.join(storeDir(), 'i18n', code + '.json'), 'utf8'))); }
  catch { return (locCache[code] = {}); }
}
/** Translate a game's short text and tags into the launcher language. English stays the fallback. */
function localizeGame(g, lang) {
  if (!g || !lang || lang === 'en') return g;
  const l = loc(lang);
  const t = (l.games && l.games[g.slug || g.id]) || {};
  const tags = Array.isArray(g.tags) ? g.tags.map(x => (l.tags && l.tags[x]) || x) : [];
  const out = { ...g, tags, tagKeys: g.tagKeys || g.tags || [] };
  if (t.shortDescription) { out.shortDescription = t.shortDescription; out.blurb = t.shortDescription; }
  if (t.description) out.description = t.description;
  return out;
}
function load() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(storeDir(), 'games.json'), 'utf8'));
    cache = raw.games || [];
  } catch { cache = []; }
  return cache;
}
const asset = rel => (rel ? 'store://' + String(rel).replace(/^\/+/, '') : '');
/** Store game as the launcher UI needs it. */
function storeGame(g, lang) {
  const downloads = {};
  for (const k of ['mac', 'win', 'linux']) downloads[k] = g.downloads?.[k] || { status: 'pending', note: 'No build found. See ' + g.projectUrl };
  const out = {
    id: g.id, kind: 'store', slug: g.slug, name: g.name, developer: g.developer, authors: g.authors,
    shortDescription: g.shortDescription, description: g.description, blurb: g.shortDescription,
    tags: g.tags || [], features: g.features || [], license: g.license, licenseUrl: g.licenseUrl,
    projectUrl: g.projectUrl, sourceUrl: g.sourceUrl, controllerSupport: g.controllerSupport || 'unknown',
    steamDeck: g.steamDeck || 'unknown', downloads, icon: asset(g.icon), screenshots: (g.screenshots || []).map(asset),
    art: asset(g.icon), cover: asset(g.cover || g.icon), banner: asset(g.banner || g.cover || g.icon), licenseFile: asset(g.licenseFile), free: true, by: 'Oasis Store', verifiedAt: g.verifiedAt, notes: g.notes || '',
  };
  return localizeGame(out, lang);
}
function list(lang) { return load().map(g => storeGame(g, lang)); }
function find(id, lang) { return list(lang).find(g => g.id === id || g.slug === id); }
function license(game) {
  const dir = storeDir();
  const rel = String(game.licenseFile || '').replace(/^store:\/\//, '');
  const file = path.resolve(dir, rel);
  if (!file.startsWith(path.resolve(dir) + path.sep)) return '';
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}
module.exports = { storeDir, list, find, license, localizeGame, loc };
