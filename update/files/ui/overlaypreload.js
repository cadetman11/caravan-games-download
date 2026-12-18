'use strict';
// Bridge for the lightweight in-game overlay window.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('oasisOverlay', {
  do: (what, details) => ipcRenderer.invoke('overlay-do', what, details),
  watch: heard => ipcRenderer.on('overlay-state', (event, state) => heard(state)),
  close: () => ipcRenderer.send('overlay-close'),
});
