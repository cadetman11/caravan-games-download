'use strict';
// Runs before a game's page: signs the two studio games in with the launcher's account. They get the
// key this computer was given, never the password. The app answers nothing for any other game.
const { ipcRenderer } = require('electron');
const who = ipcRenderer.sendSync('account-for-game');
const read = k => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };

if (who?.game === 'jerusalem') {
  localStorage.setItem('railmaps-account', JSON.stringify({ ...read('railmaps-account'), name: who.name, key: who.key }));
} else if (who?.game === 'casino') {
  localStorage.setItem('casinoName', who.name);
  localStorage.setItem('casinoKeys', JSON.stringify({ ...read('casinoKeys'), [who.name.toLowerCase()]: who.key }));
  // the casino walks straight in when this window already has a token; any value will do the first time
  if (!sessionStorage.getItem('casinoToken')) sessionStorage.setItem('casinoToken', 'launcher');
}
