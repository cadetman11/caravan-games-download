'use strict';
/* Newer launchers. The files in app/ are published beside the downloads with a list of their checksums
   (publish-update.py). A newer set is saved in the user's data folder, and boot.js starts it in place
   of the one the launcher was installed with. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LIVE = 'https://raw.githubusercontent.com/cadetman11/caravan-games-download/main/update/';
// another address can only be named for testing, and only one on this computer
const FROM = /^http:\/\/127\.0\.0\.1:\d+\/$/.test(process.env.CARAVAN_UPDATES || '') ? process.env.CARAVAN_UPDATES : LIVE;
const NAME = /^(?:[\w-]+\/)*[\w-]+\.(?:js|json|html|css|svg|png|woff2)$/;

const sum = data => crypto.createHash('sha256').update(data).digest('hex');
const numbers = v => String(v).split('.').map(Number);
function newer(a, b) {
  const x = numbers(a), y = numbers(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
const good = list => /^\d+\.\d+\.\d+$/.test(list?.version) && Object.keys(list.files || {}).every(n => NAME.test(n))
  && ['main.js', 'package.json', 'ui/index.html'].every(n => list.files[n]);

async function get(fetch, address) {
  const reply = await fetch(FROM + address, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (reply.status === 404 && address === 'update.json') return null;   // nothing has been published
  if (!reply.ok) throw new Error('The update did not download. Try again later.');
  return Buffer.from(await reply.arrayBuffer());
}

/** What is published, if it is newer than `have`; otherwise null. */
async function check(fetch, have) {
  const data = await get(fetch, 'update.json');
  const list = data && JSON.parse(data);
  return list && good(list) && newer(list.version, have) ? list : null;
}

async function install(fetch, have, userData) {
  const list = await check(fetch, have);
  if (!list) throw new Error('There is no newer version.');
  const folder = path.join(userData, 'update'), fresh = folder + '.new';
  fs.rmSync(fresh, { recursive: true, force: true });
  try {
    for (const [name, wanted] of Object.entries(list.files)) {
      const data = await get(fetch, 'files/' + name);
      if (sum(data) !== wanted) throw new Error('The update is still being published. Try again in a few minutes.');
      fs.mkdirSync(path.dirname(path.join(fresh, name)), { recursive: true });
      fs.writeFileSync(path.join(fresh, name), data);
    }
    fs.writeFileSync(path.join(fresh, 'update.json'), JSON.stringify(list));
    const prev = folder + '.prev';
    fs.rmSync(prev, { recursive: true, force: true });
    if (fs.existsSync(folder)) fs.renameSync(folder, prev);   // keep the launcher version that worked
    fs.rmSync(folder + '.trying', { force: true });
    fs.renameSync(fresh, folder);
  } finally { fs.rmSync(fresh, { recursive: true, force: true }); }
}

/** The saved newer copy to start, or null. One that did not get its window up last time is thrown away. */
function saved(have, userData) {
  const folder = path.join(userData, 'update'), mark = folder + '.trying';
  try {
    const list = JSON.parse(fs.readFileSync(path.join(folder, 'update.json'), 'utf8'));
    if (fs.existsSync(mark) || !good(list) || !newer(list.version, have)
      || Object.entries(list.files).some(([name, wanted]) => sum(fs.readFileSync(path.join(folder, name))) !== wanted)) {
      fs.rmSync(folder, { recursive: true, force: true });
      fs.rmSync(mark, { force: true });
      return null;
    }
    fs.writeFileSync(mark, '');
    return folder;
  } catch { return null; }
}

/** The launcher's window is up, so this copy works. */
const started = userData => fs.rmSync(path.join(userData, 'update.trying'), { force: true });

/** Put back the launcher version saved before the last update. Returns false if there is none. */
function rollback(userData) {
  const folder = path.join(userData, 'update'), prev = folder + '.prev', old = folder + '.rolled';
  try {
    if (!fs.existsSync(path.join(prev, 'main.js'))) return false;
    fs.rmSync(old, { recursive: true, force: true });
    if (fs.existsSync(folder)) fs.renameSync(folder, old);
    fs.renameSync(prev, folder);
    fs.rmSync(folder + '.trying', { force: true });
    fs.rmSync(old, { recursive: true, force: true });
    return true;
  } catch { return false; }
}

/* ---------- launcher updates from GitHub releases ---------- */
const RELEASES = 'https://api.github.com/repos/cadetman11/oasis/releases/latest';
// another address can only be named for testing, and only one on this computer
const RELEASES_FROM = /^http:\/\/127\.0\.0\.1:\d+\//.test(process.env.OASIS_RELEASES || '') ? process.env.OASIS_RELEASES : RELEASES;
const ASSET_URL = /^https:\/\/github\.com\/cadetman11\/oasis\/releases\/download\//;
function assetUrlOk(url) { return ASSET_URL.test(url) || (RELEASES_FROM !== RELEASES && String(url).startsWith(RELEASES_FROM)); }

/** Read a GitHub release. Notes come from the release body exactly as written. */
function releaseInfo(data) {
  const version = String(data?.tag_name || '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('The release list could not be read.');
  // GitHub sends the API address in url and the real file link in browser_download_url.
  // Use the file link when it is allowed, and the test address only for a named test server.
  const assets = (Array.isArray(data.assets) ? data.assets : [])
    .map(a => {
      if (!a || typeof a.name !== 'string' || !/^[\w.-]+$/.test(a.name)) return null;
      const browser = String(a.browser_download_url || '');
      const api = String(a.url || '');
      const url = assetUrlOk(browser) ? browser : assetUrlOk(api) ? api : '';
      if (!url) return null;
      return { name: a.name, url, browserUrl: assetUrlOk(browser) ? browser : url, size: Number(a.size) || 0, digest: typeof a.digest === 'string' ? a.digest : '' };
    })
    .filter(Boolean);
  return { version, name: String(data.name || data.tag_name || version).slice(0, 120), notes: String(data.body || '').slice(0, 20000), url: String(data.html_url || ''), publishedAt: String(data.published_at || ''), assets };
}

async function latestRelease(fetch) {
  const reply = await fetch(RELEASES_FROM, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Oasis-Launcher' }, signal: AbortSignal.timeout(20000) });
  if (!reply.ok) throw new Error('The release list did not load.');
  return releaseInfo(await reply.json());
}

/** The file in a release for this computer, or null. */
function assetFor(assets, platform, arch) {
  const name = platform === 'win32' ? 'Oasis-Setup.exe' : platform === 'darwin' ? 'Oasis-Setup.dmg' : platform === 'linux' ? 'Oasis-Linux.zip' : '';
  if (!name || (platform === 'darwin' && arch !== 'arm64' && arch !== 'x64')) return null;
  return (assets || []).find(a => a.name === name) || null;
}

/** Download a release file, check its size and SHA-256, and keep it only when the check passes. */
async function downloadRelease(fetch, asset, folder, onProgress) {
  if (!asset || !assetUrlOk(asset.url)) throw new Error('There is no file for this computer in that release.');
  fs.mkdirSync(folder, { recursive: true });
  const target = path.join(folder, asset.name), part = target + '.part';
  try {
    const reply = await fetch(asset.url, { cache: 'no-store', headers: { 'User-Agent': 'Oasis-Launcher' }, signal: AbortSignal.timeout(10 * 60 * 1000) });
    if (!reply.ok) throw new Error('The update did not download. Try again later.');
    const total = Number(asset.size) || 0;
    const chunks = [];
    if (reply.body && typeof reply.body.getReader === 'function') {
      const reader = reply.body.getReader();
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value)); got += value.length;
        if (onProgress) onProgress(got, total);
      }
    } else {
      const buf = Buffer.from(await reply.arrayBuffer());
      chunks.push(buf);
      if (onProgress) onProgress(buf.length, total || buf.length);
    }
    const data = Buffer.concat(chunks);
    if (asset.size && data.length !== asset.size) throw new Error('The download size is not right. Try again.');
    const got = sum(data);
    const want = asset.digest && asset.digest.startsWith('sha256:') ? asset.digest.slice(7).toLowerCase() : '';
    if (want && got !== want) throw new Error('The download check failed. Try again later.');
    fs.writeFileSync(part, data);
    fs.renameSync(part, target);
    return { path: target, bytes: data.length, sha256: got, verified: want ? 'sha256' : 'size' };
  } catch (e) { try { fs.rmSync(part, { force: true }); } catch { /* ignore */ } throw e; }
}

module.exports = { check, install, saved, started, newer, rollback, latestRelease, releaseInfo, assetFor, downloadRelease, RELEASES_FROM };
