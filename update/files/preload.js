'use strict';
// All the Oasis launcher page can do: ask the app for one of its named actions, and hear when things change.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('oasis', {
  do: (what, details) => ipcRenderer.invoke('do', what, details),
  watch: heard => ipcRenderer.on('state', (event, state) => heard(state)),
  copy: text => ipcRenderer.invoke('copy-text', String(text || '')),
  i18n: lang => ipcRenderer.invoke('i18n', String(lang || 'en')),
});
// old name kept so older pages or scripts still work
contextBridge.exposeInMainWorld('caravan', {
  do: (what, details) => ipcRenderer.invoke('do', what, details),
  watch: heard => ipcRenderer.on('state', (event, state) => heard(state)),
});
