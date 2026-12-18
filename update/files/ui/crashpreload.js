'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('oasisCrash', {
  onInfo: heard => ipcRenderer.on('crash-info', (event, info) => heard(info)),
  copy: text => ipcRenderer.invoke('copy-text', String(text || '')),
  close: () => window.close(),
  relaunch: () => ipcRenderer.send('crash-relaunch'),
});
