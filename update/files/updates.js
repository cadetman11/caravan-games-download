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
const NAME = /^(?:[\w-]+\/)*[\w-]+\.(?:js|json|html|css|svg|png)$/;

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
    fs.rmSync(folder, { recursive: true, force: true });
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

module.exports = { check, install, saved, started, newer };
