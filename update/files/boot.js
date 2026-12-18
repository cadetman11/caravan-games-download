'use strict';
/* Starts the newest Oasis launcher on this computer: an update saved by updates.js if there is a working
   one, otherwise the files the launcher was installed with. Copies old Caravan Games data once. */
const path = require('path');
const { app } = require('electron');
const updates = require('./updates');
const config = require('./config');

const NAME = config.NAME;
if (config.DATA_ENV) app.setPath('userData', config.DATA_ENV);
else app.setName(NAME);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  try { config.migrate(app); } catch { /* data migration is best effort */ }
  if (app.isPackaged || !/electron/i.test(process.execPath)) {
    try { app.setAppUserModelId('games.caravan.oasis'); } catch { /* not on Windows */ }
  }
  const newer = updates.saved(require('./package.json').version, app.getPath('userData'));
  try {
    require(newer ? path.join(newer, 'main.js') : './main');
  } catch (e) {
    if (!newer) throw e;
    app.relaunch();   // the mark left by saved() makes the next start throw the update away
    app.exit(0);
  }
}
