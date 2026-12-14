'use strict';
// All the launcher page can do: ask the app for one of its named actions, and hear when things change.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('caravan', {
  do: (what, details) => ipcRenderer.invoke('do', what, details),
  watch: heard => ipcRenderer.on('state', (event, state) => heard(state)),
});
