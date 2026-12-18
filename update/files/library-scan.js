'use strict';
/* Finds games already on this computer: Steam, Epic, GOG, itch.io and standalone game apps.
   Nothing is changed until the player chooses "Add all" or adds one game. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const HOME = () => process.env.HOME || process.env.USERPROFILE || '';
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const read = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const listDir = p => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };
function exe(cmd, args, timeout = 8000) {
  return new Promise(resolve => execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 4e6 }, (e, out) => resolve(e ? '' : String(out || ''))));
}

/** Match an installed game's name to an Oasis store or studio title for description and tags. */
function matcher(catalogGames) {
  const known = catalogGames.map(g => ({ id: g.id, name: g.name, icon: g.icon, slug: g.slug, controllerSupport: g.controllerSupport, steamDeck: g.steamDeck }));
  return name => {
    const n = norm(name);
    if (!n) return null;
    return known.find(k => { const kn = norm(k.name); return kn === n || (kn.length > 4 && (n.includes(kn) || kn.includes(n))) || (n.length > 4 && kn.includes(n.slice(0, 12))) && n.slice(0, 8) === kn.slice(0, 8); }) || null;
  };
}

function parseVdf(text) {
  const out = {};
  const re = /"([^"]+)"\s+"([^"]*)"/g;
  let m;
  while ((m = re.exec(text))) out[m[1].toLowerCase()] = m[2];
  return out;
}

async function scanSteam(platform, add) {
  const roots = [];
  if (platform === 'darwin') roots.push(path.join(HOME(), 'Library/Application Support/Steam'));
  else if (platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:/Program Files', pf86 = process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)';
    roots.push(path.join(pf86, 'Steam'), path.join(pf, 'Steam'));
    const reg = await exe('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']);
    const m = /SteamPath\s+REG_SZ\s+(.+)/.exec(reg); if (m) roots.push(m[1].trim().replace(/\//g, path.sep));
  } else roots.push(path.join(HOME(), '.steam/steam'), path.join(HOME(), '.local/share/Steam'), path.join(HOME(), '.var/app/com.valvesoftware.Steam/.local/share/Steam'));
  const libs = new Set(roots);
  for (const root of [...libs]) {
    const vdf = read(path.join(root, 'steamapps/libraryfolders.vdf'));
    for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libs.add(m[1].replace(/\\\\/g, '\\'));
    const cfg = read(path.join(root, 'config/libraryfolders.vdf'));
    for (const m of cfg.matchAll(/"path"\s+"([^"]+)"/g)) libs.add(m[1].replace(/\\\\/g, '\\'));
  }
  for (const lib of libs) {
    const steamapps = path.join(lib, 'steamapps');
    for (const e of listDir(steamapps)) {
      if (!/^appmanifest_\d+\.acf$/i.test(e.name)) continue;
      const info = parseVdf(read(path.join(steamapps, e.name)));
      const appid = info.appid || (/appmanifest_(\d+)/.exec(e.name) || [])[1];
      const name = info.name, installdir = info.installdir;
      if (!appid || !name) continue;
      // skip Valve's own runtimes and tools
      if (/^(Steamworks Shared|Steam Linux Runtime|Proton|SteamVR|Steam Controller Configs)/i.test(name)) continue;
      const folder = path.join(steamapps, 'common', installdir || '');
      add({ name, source: 'steam', appid, path: exists(folder) ? folder : '', launch: { type: 'steam', appid }, art: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`, icon: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/logo.png` });
    }
  }
}

function scanEpic(platform, add) {
  const dirs = [];
  if (platform === 'win32') dirs.push(path.join(process.env.ProgramData || 'C:/ProgramData', 'Epic/EpicGamesLauncher/Data/Manifests'));
  else if (platform === 'darwin') dirs.push(path.join(HOME(), 'Library/Application Support/Epic/EpicGamesLauncher/Data/Manifests'));
  for (const dir of dirs) for (const e of listDir(dir)) {
    if (!/\.item$/i.test(e.name)) continue;
    let j; try { j = JSON.parse(read(path.join(dir, e.name))); } catch { continue; }
    const name = j.DisplayName || j.AppDisplayName || j.CatalogItemId;
    const loc = j.InstallLocation || '';
    if (!name || !loc) continue;
    const exeRel = j.LaunchExecutable || '';
    add({ name, source: 'epic', path: loc, launch: exeRel ? { type: 'run', file: path.join(loc, exeRel) } : { type: 'url', url: 'com.epicgames.launcher://apps/' + (j.AppName || j.CatalogItemId) + '?action=launch&silent=true' } });
  }
}

function scanGog(platform, add) {
  const roots = [];
  if (platform === 'win32') {
    roots.push(path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'GOG Galaxy/Games'), path.join(process.env.ProgramData || 'C:/ProgramData', 'GOG.com/Galaxy/Games'), 'C:/GOG Games', 'D:/GOG Games');
  } else if (platform === 'darwin') roots.push(path.join(HOME(), 'GOG Games'), '/Applications');
  else roots.push(path.join(HOME(), 'GOG Games'), path.join(HOME(), '.local/share/gog'), path.join(HOME(), 'Games'));
  for (const root of roots) {
    for (const e of listDir(root)) {
      if (!e.isDirectory()) continue;
      const dir = path.join(root, e.name);
      let infoFile = '';
      if (e.name.endsWith('.app')) {
        const res = path.join(dir, 'Contents/Resources');
        const g = listDir(res).find(x => /^goggame-.*\.info$/i.test(x.name));
        if (g) infoFile = path.join(res, g.name);
      } else {
        const g = listDir(dir).find(x => /^goggame-.*\.info$/i.test(x.name));
        if (g) infoFile = path.join(dir, g.name);
      }
      if (!infoFile) continue;
      let info = {}; try { info = JSON.parse(read(infoFile)); } catch { continue; }
      const name = info.name || e.name.replace(/\.app$/, '');
      const task = (info.playTasks || []).find(t => t.isPrimary) || (info.playTasks || []).find(t => t.type === 'FileTask');
      let launch;
      if (e.name.endsWith('.app')) launch = { type: 'app', file: dir };
      else if (task && task.path) launch = { type: 'run', file: path.join(dir, task.path), args: task.arguments ? String(task.arguments).split(' ') : [] };
      else launch = { type: 'run', file: path.join(dir, (task && task.workingDir) || '') };
      add({ name, source: 'gog', path: dir, launch });
    }
  }
}

function scanItch(platform, add) {
  const roots = platform === 'win32' ? [path.join(process.env.APPDATA || '', 'itch/apps')]
    : platform === 'darwin' ? [path.join(HOME(), 'Library/Application Support/itch/apps')]
      : [path.join(HOME(), '.config/itch/apps'), path.join(HOME(), '.local/share/itch/apps')];
  for (const root of roots) for (const e of listDir(root)) {
    if (!e.isDirectory()) continue;
    const dir = path.join(root, e.name);
    let target = '';
    for (const sub of listDir(dir)) {
      if (!sub.isDirectory() && /\.(exe|sh|appimage)$/i.test(sub.name)) target = path.join(dir, sub.name);
      if (sub.isDirectory() && sub.name.endsWith('.app')) target = path.join(dir, sub.name);
    }
    if (!target) {
      const who = listDir(dir).find(x => x.isDirectory());
      if (who) for (const sub of listDir(path.join(dir, who.name))) if (/\.(exe|sh|appimage)$/i.test(sub.name) || sub.name.endsWith('.app')) target = path.join(dir, who.name, sub.name);
    }
    const launch = target ? (target.endsWith('.app') ? { type: 'app', file: target } : { type: 'run', file: target }) : { type: 'url', url: 'itch://library' };
    add({ name: e.name, source: 'itch', path: dir, launch });
  }
}

async function scanStandalone(platform, add, knownNames) {
  const known = knownNames.map(norm).filter(Boolean);
  const looksLikeGame = name => { const n = norm(name); return known.some(k => k.length > 3 && (n === k || n.includes(k) || k.includes(n))); };
  if (platform === 'darwin') {
    for (const root of ['/Applications', path.join(HOME(), 'Applications')]) for (const e of listDir(root)) {
      if (!e.name.endsWith('.app')) continue;
      const dir = path.join(root, e.name);
      const plist = read(path.join(dir, 'Contents/Info.plist'));
      const game = /public\.app-category\.games/.test(plist) || looksLikeGame(e.name.replace(/\.app$/, ''));
      if (!game) continue;
      const m = /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(plist);
      if (!m) continue;
      add({ name: e.name.replace(/\.app$/, ''), source: 'standalone', path: dir, launch: { type: 'app', file: dir }, icon: path.join(dir, 'Contents/Resources/AppIcon.icns') });
    }
  } else if (platform === 'linux') {
    const dirs = ['/usr/share/applications', '/usr/local/share/applications', path.join(HOME(), '.local/share/applications'), '/var/lib/flatpak/exports/share/applications', '/var/lib/snapd/desktop/applications'];
    const seen = new Set();
    for (const root of dirs) for (const e of listDir(root)) {
      if (!e.name.endsWith('.desktop')) continue;
      const text = read(path.join(root, e.name));
      if (!/^Categories=.*Game/m.test(text)) continue;
      const name = (/^Name=(.+)$/m.exec(text) || [])[1], execLine = (/^Exec=(.+)$/m.exec(text) || [])[1];
      if (!name || !execLine || seen.has(norm(name))) continue;
      if (/uninstall|wine|steam|itch|gog|heroic|lutris|retroarch|dosbox/i.test(name + execLine)) continue;
      seen.add(norm(name));
      add({ name, source: 'standalone', path: '', launch: { type: 'cmd', cmd: execLine.replace(/%[fFuUdDnNickvm]/g, '').trim() } });
    }
  } else if (platform === 'win32') {
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], path.join(process.env.LOCALAPPDATA || '', 'Programs')].filter(Boolean);
    for (const root of roots) for (const e of listDir(root)) {
      if (!e.isDirectory()) continue;
      if (!looksLikeGame(e.name)) continue;
      const found = findGameExe(path.join(root, e.name), e.name);
      if (found) add({ name: e.name, source: 'standalone', path: path.join(root, e.name), launch: { type: 'run', file: found } });
    }
  }
}

function findGameExe(dir, name) {
  const want = norm(name);
  let best = '';
  const walk = (d, depth) => {
    if (depth > 2) return;
    for (const e of listDir(d)) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/\.exe$/i.test(e.name) && !/unins|setup|crash|launcher|updater|redist|vcredist/i.test(e.name)) {
        const n = norm(e.name.replace(/\.exe$/i, ''));
        if (n === want || n.includes(want.slice(0, 8)) || (want.length > 3 && want.includes(n))) { best = best || full; }
        else if (!best) best = full;
      }
    }
  };
  walk(dir, 0);
  return best;
}

/** Scan every store and the standalone game apps. Returns the list, without adding it to the library. */
async function scan({ platform = process.platform, catalogGames = [], log } = {}) {
  const found = [];
  const keys = new Set();
  const match = matcher(catalogGames);
  const add = item => {
    if (!item.name || !item.launch) return;
    const k = item.source + ':' + (item.appid || norm(item.name));
    if (keys.has(k)) return;
    keys.add(k);
    const m = match(item.name);
    const id = 'ext-' + crypto.createHash('sha1').update(item.source + '|' + (item.appid || item.path || item.name)).digest('hex').slice(0, 10);
    found.push({
      id, name: item.name, source: item.source, appid: item.appid || '', path: item.path || '', launch: item.launch,
      art: (m && m.icon) || item.art || '', icon: item.icon || '', matched: m ? m.id : '', tags: m ? [item.source] : [item.source],
      controllerSupport: m ? m.controllerSupport : 'unknown', steamDeck: m ? m.steamDeck : 'unknown',
      needsSteam: item.launch.type === 'steam',
    });
  };
  const steps = [() => scanSteam(platform, add), () => scanEpic(platform, add), () => scanGog(platform, add), () => scanItch(platform, add), () => scanStandalone(platform, add, catalogGames.map(g => g.name))];
  for (const step of steps) {
    try { await step(); } catch (e) { log && log('scan step failed: ' + e.message); }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { scan, matcher, norm };
