'use strict';
/* Lightweight in-game overlay: browser, achievement tracker, notepad, FPS counter and friends chat.
   Off by default. It is a separate always-on-top window and never injects code into other games.
   Safe mode (the default when the overlay is turned on) never forces itself over fullscreen games.
   What it cannot do: draw inside a game's own window, read a game's frame rate, or show over
   exclusive-fullscreen games. Those need native code for each system. */
const path = require('path');
const { BrowserWindow, globalShortcut, ipcMain, clipboard, shell, screen } = require('electron');

let overlay = null, settings = { enabled: false, safeMode: true }, shortcutOk = false, getStateFn = null;
const SHORTCUT = 'CommandOrControl+Shift+O';

function create() {
  if (overlay && !overlay.isDestroyed()) return overlay;
  overlay = new BrowserWindow({
    width: 980, height: 640, minWidth: 640, minHeight: 400, show: false, frame: false, resizable: true, skipTaskbar: true,
    backgroundColor: '#0b0907', title: 'Oasis Overlay',
    webPreferences: { preload: path.join(__dirname, 'ui', 'overlaypreload.js'), contextIsolation: true, sandbox: false, nodeIntegration: false, webviewTag: true },
  });
  overlay.setMenu?.(null);
  overlay.loadFile(path.join(__dirname, 'ui', 'overlay.html'));
  overlay.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  overlay.on('closed', () => { overlay = null; });
  return overlay;
}

function sendState() {
  if (!overlay || overlay.isDestroyed() || overlay.webContents.isLoading()) return;
  const state = { ...(getStateFn ? getStateFn() : {}), ...status() };
  overlay.webContents.send('overlay-state', state);
}

function applySettings(next) {
  settings = { ...settings, ...next };
  if (settings.enabled) {
    try { shortcutOk = globalShortcut.register(SHORTCUT, toggle); } catch { shortcutOk = false; }
  } else {
    try { globalShortcut.unregister(SHORTCUT); } catch { /* not registered */ }
    shortcutOk = false;
    hide();
  }
  sendState();
}

function place() {
  try {
    const area = screen.getPrimaryDisplay().workArea;
    const [w, h] = overlay.getSize();
    overlay.setPosition(Math.round(area.x + (area.width - w) / 2), Math.round(area.y + (area.height - h) / 2));
  } catch { /* keep the current place */ }
}

function show(focus = true) {
  if (!overlay || overlay.isDestroyed()) return;
  // Safe mode: stay a normal window. Do not float above fullscreen games (anti-cheat and fullscreen safety).
  overlay.setAlwaysOnTop(!settings.safeMode, 'floating');
  overlay.setFullScreenable(false);
  overlay.setSkipTaskbar(!settings.safeMode);
  if (!overlay.isVisible()) { place(); overlay.showInactive(); }
  if (focus) overlay.focus();
  sendState();
}
function hide() { if (overlay && !overlay.isDestroyed() && overlay.isVisible()) overlay.hide(); }
function toggle() {
  if (!settings.enabled) return { error: 'The overlay is off. Turn it on in Settings.' };
  if (!overlay || overlay.isDestroyed()) create();
  if (overlay.isVisible()) { hide(); return { open: false }; }
  show(true);
  return { open: true };
}
function status() { return { enabled: settings.enabled, safeMode: settings.safeMode, open: !!(overlay && !overlay.isDestroyed() && overlay.isVisible()), shortcut: SHORTCUT, shortcutOk, available: !!(overlay && !overlay.isDestroyed()) }; }

function wire(handlers, getState) {
  getStateFn = getState;
  ipcMain.handle('overlay-do', async (event, what, details) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win !== overlay) return null;
    if (what === 'state') return { ...getState(), ...status() };
    if (what === 'hide') { hide(); return status(); }
    if (what === 'openExternal') { const url = String(details?.url || ''); if (/^https:\/\//.test(url)) shell.openExternal(url); return {}; }
    if (what === 'openBrowser') { const url = String(details?.url || ''); if (/^https:\/\//.test(url)) { hide(); shell.openExternal(url); } return {}; }
    if (what === 'noteLoad' || what === 'noteSave') {
      return handlers.notes?.(what, details) || {};
    }
    if (handlers[what]) {
      const res = await handlers[what](details || {});
      const state = { ...getState(), ...status(), ...(res && typeof res === 'object' ? res : {}) };
      if (overlay && !overlay.isDestroyed()) overlay.webContents.send('overlay-state', state);
      return state;
    }
    if (handlers.act) {
      const res = await handlers.act(what, details || {});
      const state = { ...getState(), ...status(), ...(res && typeof res === 'object' ? res : {}) };
      if (overlay && !overlay.isDestroyed()) overlay.webContents.send('overlay-state', state);
      return state;
    }
    return null;
  });
  ipcMain.on('overlay-copy', (event, text) => { if (overlay && event.sender === overlay.webContents) clipboard.writeText(String(text || '')); });
  ipcMain.on('overlay-close', event => { if (overlay && event.sender === overlay.webContents) hide(); });
}

module.exports = { create, applySettings, toggle, show, hide, status, wire, SHORTCUT };
