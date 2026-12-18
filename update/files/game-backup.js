'use strict';
/* Keeps the last good copy of a game folder before an update, and puts it back on rollback.
   Plain file work, so the launcher and the tests use the same code. */
const fs = require('fs');
const path = require('path');

/** Move `folder` to `backupFolder` and save `meta` beside it. Returns false when there is no folder. */
function keepBackup(folder, backupFolder, metaFile, meta) {
  if (!fs.existsSync(folder)) return false;
  if (metaFile) {
    fs.mkdirSync(path.dirname(metaFile), { recursive: true });
    fs.writeFileSync(metaFile, JSON.stringify(meta || {}));
  }
  fs.rmSync(backupFolder, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(backupFolder), { recursive: true });
  fs.renameSync(folder, backupFolder);
  return true;
}

/** Put the saved copy back in place. Returns the saved meta, or null when there is no backup. */
function restoreBackup(folder, backupFolder, metaFile) {
  if (!fs.existsSync(backupFolder)) return null;
  const broken = folder + '.broken';
  fs.rmSync(broken, { recursive: true, force: true });
  if (fs.existsSync(folder)) fs.renameSync(folder, broken);
  fs.renameSync(backupFolder, folder);
  if (fs.existsSync(broken)) fs.rmSync(broken, { recursive: true, force: true });
  let meta = null;
  if (metaFile) {
    try { meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')); } catch { meta = null; }
    fs.rmSync(metaFile, { force: true });
  }
  return meta || {};
}

module.exports = { keepBackup, restoreBackup };
