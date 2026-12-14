'use strict';
/* Starts the newest launcher on this computer: an update saved by updates.js if there is a working
   one, otherwise the files the launcher was installed with. */
const path = require('path');
const { app } = require('electron');
const updates = require('./updates');

if (process.env.CARAVAN_DATA) app.setPath('userData', process.env.CARAVAN_DATA);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  const newer = updates.saved(require('./package.json').version, app.getPath('userData'));
  try {
    require(newer ? path.join(newer, 'main.js') : './main');
  } catch (e) {
    if (!newer) throw e;
    app.relaunch();   // the mark left by saved() makes the next start throw the update away
    app.exit(0);
  }
}
