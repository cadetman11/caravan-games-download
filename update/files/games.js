'use strict';
/* Downloading games to this computer. A web game is copied file by file, following what its page asks
   for, so it can be played with no internet. A program is a zip that is unpacked and then started. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const MOST_FILES = 600, MOST_BYTES = 300e6, MOST_PROGRAM = 3e9;
const SYSTEM = { darwin: 'mac', win32: 'win' }[process.platform] || 'linux';

/** The file a relative name stands for inside `folder`, or null if it would be outside it. */
function inside(folder, name) {
  const file = path.resolve(folder, '.' + path.sep + name);
  return file.startsWith(path.resolve(folder) + path.sep) ? file : null;
}

async function download(fetch, address) {
  const reply = await fetch(address, { cache: 'no-store' });
  if (!reply.ok) throw new Error(`Could not download ${address} (${reply.status}).`);
  return reply;
}

const TEXT = new Set(['.html', '.htm', '.css']);
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const manifestError = message => Object.assign(new Error(message), { manifest: true });

/** The front page URL and the folder URL every game file is named under. */
function frontOf(address) {
  const front = new URL(address);
  if (!front.pathname.endsWith('/') && !/\.html?$/i.test(front.pathname)) front.pathname += '/';
  return { front, base: new URL('.', front) };
}

/** The local name for a URL: its path under the site, or a hashed name under _outside/. */
function nameFor(url, base) {
  if (url.origin === base.origin && url.pathname.startsWith(base.pathname)) {
    const name = decodeURIComponent(url.pathname.slice(base.pathname.length));
    return !name || name.endsWith('/') ? name + 'index.html' : name;
  }
  const end = (path.extname(url.pathname).match(/^\.[a-z0-9]{1,5}$/i) || [''])[0];
  return '_outside/' + crypto.createHash('sha256').update(url.href).digest('hex').slice(0, 20) + end;
}

/** Point every link in a page or style sheet at the local copy returned by `take`. */
async function rewriteLinks(text, from, name, kind, base, take) {
  const wanted = [], sheets = new Set();
  if (kind !== '.css')
    for (const tag of text.matchAll(/<(script|img|audio|video|source|link)\b[^>]*>/gi)) {
      const rel = /\brel\s*=\s*["']?([a-z- ]+)/i.exec(tag[0])?.[1] || '';
      if (tag[1].toLowerCase() === 'link' && !/stylesheet|icon|preload|manifest/i.test(rel)) continue;
      const link = /\b(?:src|href)\s*=\s*(["'])(.*?)\1/i.exec(tag[0])?.[2];
      if (link) wanted.push(link);
      if (link && /stylesheet/i.test(rel)) sheets.add(link);
    }
  // a quoted address is taken whole, so url(...) written inside a data: picture is not mistaken for a file
  for (const m of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"'()\s]+))\s*\)/gi)) wanted.push(m[1] ?? m[2] ?? m[3]);
  for (const link of new Set(wanted)) {
    if (/^(data:|blob:|#|javascript:)/i.test(link)) continue;
    const url = new URL(link, from);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
    url.hash = '';
    // a style sheet from elsewhere may have no ending, and is refused unless it is served as one
    const unnamed = sheets.has(link) && url.origin !== base.origin && !/\.css$/i.test(url.pathname);
    const local = await take(url, unnamed ? nameFor(url, base) + '.css' : undefined);
    text = text.split(link).join(path.posix.relative(path.posix.dirname(name), local));
  }
  // a copied file no longer matches a fingerprint made for the original
  return text.replace(/\s(integrity|crossorigin)\s*=\s*(["']).*?\2/gi, '');
}

/** Copy a web game into `folder`, with index.html as its front page. */
async function copySite(fetch, address, folder, progress) {
  const { front, base } = frontOf(address);
  const done = new Map();   // address -> name inside the folder
  let count = 0, bytes = 0;

  async function take(url, as) {
    url.hash = '';
    if (done.has(url.href)) return done.get(url.href);
    const name = as || nameFor(url, base);
    const file = inside(folder, name);
    if (!file) throw new Error('This game has a file that cannot be saved safely.');
    done.set(url.href, name);
    if (++count > MOST_FILES) throw new Error('This game has too many files to download.');
    let body = Buffer.from(await (await download(fetch, url.href)).arrayBuffer());
    bytes += body.length;
    if (bytes > MOST_BYTES) throw new Error('This game is too big to download.');
    progress(`Downloading, ${count} files (${(bytes / 1e6).toFixed(1)} MB)`);
    const kind = path.extname(name).toLowerCase();
    if (TEXT.has(kind)) body = Buffer.from(await rewriteLinks(body.toString('utf8'), url, name, kind, base, take));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return name;
  }

  await take(front, 'index.html');
}

/** Check that a site manifest has safe names, real hashes, and a front page. */
function validManifest(manifest, folder) {
  if (!manifest || typeof manifest !== 'object' || typeof manifest.version !== 'string' || !manifest.version) return false;
  if (!manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) return false;
  const names = Object.keys(manifest.files);
  if (!names.length || names.length > MOST_FILES || !names.includes('index.html')) return false;
  for (const name of names) {
    if (name.startsWith('_outside/') || name === 'site-manifest.json' || name.includes('\\') || name.startsWith('/')) return false;
    const parts = name.split('/');
    if (parts.some(p => !p || p === '.' || p === '..')) return false;
    if (!inside(folder, name)) return false;
    if (typeof manifest.files[name] !== 'string' || !/^[0-9a-f]{64}$/i.test(manifest.files[name])) return false;
  }
  return true;
}

/** Copy a web game into `folder`, updating only new or changed files when the site has a manifest.
    `oldFolder` is the installed copy to reuse, and `previousState` its last {version, files, local}.
    A missing or invalid manifest, or a file that fails its manifest hash, falls back to a full copySite. */
async function syncSite(fetch, address, folder, progress, oldFolder = null, previousState = null) {
  const { base } = frontOf(address);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });

  async function full(reason) {
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    await copySite(fetch, address, folder, progress);
    return { mode: 'full', fallback: true, reason, version: null, files: null, local: null, downloaded: null, reused: null, removed: [] };
  }

  let manifest = null;
  try {
    const reply = await download(fetch, new URL('site-manifest.json', base).href);
    manifest = await reply.json();
  } catch (e) { /* no manifest: fall back to the old full copy */ }
  if (!validManifest(manifest, folder)) return full('Site manifest is missing or invalid.');

  const manifestFiles = new Map(Object.entries(manifest.files).map(([name, hash]) => [name, hash.toLowerCase()]));
  const prev = previousState && typeof previousState === 'object' && previousState.files && typeof previousState.files === 'object'
    && previousState.local && typeof previousState.local === 'object' ? previousState : null;
  const removed = prev ? Object.keys(prev.files).filter(name => !manifestFiles.has(name)) : [];
  const oldLocal = new Map();
  const written = new Set();
  const localHashes = {};
  const inFlight = new Map();
  let downloaded = 0, downloadedBytes = 0, reused = 0;

  const hashOld = name => {
    if (oldLocal.has(name)) return oldLocal.get(name);
    let hash = null;
    if (oldFolder) {
      const source = inside(oldFolder, name);
      try { if (source && fs.statSync(source).isFile()) hash = sha256(fs.readFileSync(source)); } catch { /* missing */ }
    }
    oldLocal.set(name, hash);
    return hash;
  };
  const claim = name => {
    if (written.has(name)) return false;
    written.add(name);
    if (written.size > MOST_FILES) throw new Error('This game has too many files to download.');
    return true;
  };
  const copyOld = name => {
    const source = inside(oldFolder, name), target = inside(folder, name);
    if (!source || !target) throw manifestError(`Unsafe file name in the previous copy: ${name}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  };
  const writeOut = (name, body, knownHash = null) => {
    const target = inside(folder, name);
    if (!target) throw manifestError(`Unsafe file name in the site manifest: ${name}`);
    claim(name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, body);
    localHashes[name] = knownHash || sha256(body);
  };
  const fetchRaw = async url => {
    const reply = await download(fetch, url.href);
    const body = Buffer.from(await reply.arrayBuffer());
    downloaded++;
    downloadedBytes += body.length;
    if (downloadedBytes > MOST_BYTES) throw new Error('This game is too big to download.');
    progress(`Downloading, ${downloaded} files (${(downloadedBytes / 1e6).toFixed(1)} MB)`);
    return body;
  };

  // A local link must be listed in the manifest; external links live in the shared _outside cache.
  async function takeRef(url, as) {
    if (url.origin === base.origin && url.pathname.startsWith(base.pathname)) {
      const local = as || nameFor(url, base);
      if (!manifestFiles.has(local)) throw manifestError(`The site manifest is missing ${local}.`);
      return local;
    }
    return takeExternal(url, as);
  }
  async function takeExternal(url, as) {
    const name = as || nameFor(url, base);
    if (inFlight.has(url.href)) return inFlight.get(url.href);
    inFlight.set(url.href, name);
    const old = oldFolder ? hashOld(name) : null;
    const known = prev && prev.local ? prev.local[name] : undefined;
    if (old && (known === undefined || known === old)) {
      if (claim(name)) { copyOld(name); reused++; }
      localHashes[name] = old;
      return name;
    }
    const body = await fetchRaw(url);
    const kind = path.extname(name).toLowerCase();
    if (TEXT.has(kind)) writeOut(name, Buffer.from(await rewriteLinks(body.toString('utf8'), url, name, kind, base, takeRef)));
    else writeOut(name, body);
    return name;
  }

  try {
    let reusedText = false;
    for (const [name, rawHash] of manifestFiles) {
      const kind = path.extname(name).toLowerCase();
      const old = oldFolder ? hashOld(name) : null;
      if (TEXT.has(kind)) {
        const canReuse = prev && prev.files[name] === rawHash && prev.local[name] && old && prev.local[name] === old;
        if (canReuse) {
          if (claim(name)) { copyOld(name); reused++; }
          localHashes[name] = old;
          reusedText = true;
          continue;
        }
        const url = new URL(name.split('/').map(encodeURIComponent).join('/'), base);
        const body = await fetchRaw(url);
        if (sha256(body) !== rawHash) throw manifestError(`The manifest hash does not match ${name}.`);
        writeOut(name, Buffer.from(await rewriteLinks(body.toString('utf8'), url, name, kind, base, takeRef)));
      } else {
        if (old === rawHash) {
          if (claim(name)) { copyOld(name); reused++; }
          localHashes[name] = rawHash;
          continue;
        }
        const url = new URL(name.split('/').map(encodeURIComponent).join('/'), base);
        const body = await fetchRaw(url);
        if (sha256(body) !== rawHash) throw manifestError(`The manifest hash does not match ${name}.`);
        writeOut(name, body, rawHash);
      }
    }
    // Pages copied unchanged still need the cached external files they point at.
    if (reusedText && prev) {
      for (const [name, expected] of Object.entries(prev.local)) {
        if (!name.startsWith('_outside/') || localHashes[name] !== undefined) continue;
        const old = oldFolder ? hashOld(name) : null;
        if (!old || old !== expected) throw manifestError(`A cached outside file is missing or damaged: ${name}`);
        if (claim(name)) { copyOld(name); reused++; }
        localHashes[name] = old;
      }
    }
  } catch (e) {
    if (e && e.manifest) return full(e.message);
    throw e;
  }

  const sortedLocal = Object.fromEntries(Object.keys(localHashes).sort().map(name => [name, localHashes[name]]));
  return { mode: 'incremental', fallback: false, version: manifest.version, files: Object.fromEntries(manifestFiles), local: sortedLocal, downloaded, reused, removed, bytes: downloadedBytes };
}

const run = (file, args) => new Promise((ok, no) => execFile(file, args, { maxBuffer: 1e7 }, e => (e ? no(e) : ok())));

/** Unpack a zip with the tool each system already has. All three refuse names that climb out of the folder. */
function unzip(zip, folder) {
  if (SYSTEM === 'mac') return run('/usr/bin/ditto', ['-x', '-k', zip, folder]);
  if (SYSTEM === 'win') return run('tar', ['-xf', zip, '-C', folder]);
  return run('unzip', ['-q', '-o', zip, '-d', folder]);
}

async function installProgram(fetch, game, folder, progress) {
  if (!game.files[SYSTEM]) throw new Error('This game is not made for this kind of computer.');
  const reply = await download(fetch, game.files[SYSTEM]);
  const zip = folder + '.zip', total = Number(reply.headers.get('content-length')) || 0;
  const out = fs.openSync(zip, 'w');
  try {
    let bytes = 0, told = 0;
    for await (const piece of reply.body) {
      bytes += piece.length;
      if (bytes > MOST_PROGRAM) throw new Error('This game is too big to download.');
      fs.writeSync(out, piece);
      if (Date.now() - told > 400) { told = Date.now(); progress(`Downloading ${(bytes / 1e6).toFixed(0)}${total ? ' of ' + (total / 1e6).toFixed(0) : ''} MB`); }
    }
    fs.closeSync(out);
    progress('Unpacking');
    fs.mkdirSync(folder, { recursive: true });
    await unzip(zip, folder);
  } finally {
    try { fs.closeSync(out); } catch { /* already closed */ }
    fs.rmSync(zip, { force: true });
  }
  const start = inside(folder, game.run[SYSTEM]);
  if (!start || !fs.existsSync(start)) throw new Error(`The download does not contain ${game.run[SYSTEM]}.`);
}

/** Start an installed program; `ended` is called when it closes. */
/** Starts a downloaded program and returns a function that stops it. */
function startProgram(game, folder, ended, extraEnv = {}) {
  const start = inside(folder, game.run[SYSTEM]);
  if (!start || !fs.existsSync(start)) throw new Error('The game is missing. Uninstall it and install it again.');
  if (SYSTEM !== 'win' && fs.statSync(start).isFile()) fs.chmodSync(start, 0o755);
  const app = SYSTEM === 'mac' && start.endsWith('.app');
  const env = { ...process.env, ...extraEnv };
  const child = app ? spawn('/usr/bin/open', ['-W', '-n', start], { stdio: 'ignore', env })
    : spawn(start, [], { cwd: path.dirname(start), stdio: 'ignore', detached: true, env });
  let done = false;
  const over = () => { if (!done) { done = true; ended(); } };
  child.on('exit', over);
  child.on('error', over);
  return () => {
    const end = force => {
      if (done) return;
      try {
        // a Mac app is started by `open`, so the app itself is found by where its program file is
        if (app) execFile('/usr/bin/pkill', [force ? '-KILL' : '-TERM', '-f', `^${(start + '/Contents/MacOS/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`], () => {});
        else if (SYSTEM === 'win') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
        else process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM');   // the game and anything it started
      } catch { /* it has already ended */ }
    };
    end(false);
    setTimeout(end, 5000, true);
  };
}

/** What is in a game's folder: each file's checksum, so damage can be found later. */
async function snapshot(folder, under = '', found = {}) {
  for (const entry of await fs.promises.readdir(path.join(folder, under), { withFileTypes: true })) {
    const name = under ? under + '/' + entry.name : entry.name, full = path.join(folder, name);
    if (entry.isDirectory()) await snapshot(folder, name, found);
    else if (entry.isSymbolicLink()) found[name] = 'link:' + await fs.promises.readlink(full);
    else if (entry.isFile()) {
      const hash = crypto.createHash('sha256');
      for await (const piece of fs.createReadStream(full)) hash.update(piece);
      found[name] = hash.digest('hex');
    }
  }
  return found;
}

/** The recorded files that are now missing or different. Files a game has added since are left alone. */
async function damaged(folder, recorded) {
  const now = await snapshot(folder).catch(() => ({}));
  return Object.keys(recorded).filter(name => now[name] !== recorded[name]);
}

module.exports = { SYSTEM, inside, copySite, syncSite, installProgram, startProgram, snapshot, damaged };
