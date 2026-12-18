'use strict';
/* Product names and addresses for Oasis by Caravan Games. */
const fs = require('fs');
const path = require('path');

const NAME = 'Oasis by Caravan Games';
const SHORT = 'Oasis';
const STUDIO = 'Caravan Games';
const VERSION = require('./package.json').version;
// The Oasis account/store server. Set OASIS_SERVER to use another one. CARAVAN_SERVER (old name) is kept for tests.
const LIVE = 'https://caravan-game.onrender.com';
const OLD_LIVE = 'https://casino-game-x5ud.onrender.com';
const localHttp = v => (/^http:\/\/127\.0\.0\.1:\d+$/.test(v || '') ? v : '');
const SERVER = localHttp(process.env.OASIS_SERVER) || localHttp(process.env.CARAVAN_SERVER) || (process.env.OASIS_SERVER || '').replace(/\/$/, '') || LIVE;
// Accounts made before Oasis lived on the old casino server. They still sign in there and are copied here.
const LEGACY = localHttp(process.env.CARAVAN_LEGACY) || (SERVER === LIVE || SERVER === OLD_LIVE ? OLD_LIVE : '');
const UPDATES = 'https://raw.githubusercontent.com/cadetman11/caravan-games-download/main/update/';
const SITE = 'https://caravan-game.onrender.com';

const DATA_ENV = process.env.OASIS_DATA || process.env.CARAVAN_DATA || '';

function migrate(app, log) {
  // The old launcher kept its data in "Caravan Games" (product name). Copy it once to the Oasis folder.
  const appData = app.getPath('appData');
  const fresh = app.getPath('userData');
  const olds = [path.join(appData, 'Caravan Games'), path.join(appData, 'caravan-games'), path.join(appData, 'CaravanGames')];
  let from = '';
  if (!fs.existsSync(path.join(fresh, 'account.json')) && !fs.existsSync(path.join(fresh, 'library.json'))) {
    from = olds.find(d => d !== fresh && fs.existsSync(d) && (fs.existsSync(path.join(d, 'account.json')) || fs.existsSync(path.join(d, 'library.json')))) || '';
    if (from) {
      fs.mkdirSync(fresh, { recursive: true });
      fs.cpSync(from, fresh, { recursive: true, force: false, errorOnExist: false });
      log && log(`Copied launcher data from ${from} to ${fresh}`);
    }
  }
  return from;
}

module.exports = { NAME, SHORT, STUDIO, VERSION, SERVER, LEGACY, UPDATES, SITE, NAME_OLD: 'Caravan Games', DATA_ENV, migrate, LIVE, OLD_LIVE };
