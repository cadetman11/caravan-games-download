'use strict';
/* System helpers: keyboard layout detection, language choice and a small crash log. */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const LANGS = ['en', 'pt', 'ar', 'he', 'es', 'ru', 'zh', 'ja', 'it', 'mc', 'de'];
const RTL = new Set(['ar', 'he']);

function run(cmd, args, timeout = 4000) {
  return new Promise(resolve => execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => resolve(err ? '' : String(stdout || ''))));
}

/** Keyboard layout as a short name ("us", "fr", "de", ...). Used for shortcut hints in the UI. */
async function keyboardLayout(platform = process.platform) {
  try {
    if (platform === 'darwin') {
      const out = await run('defaults', ['read', path.join(process.env.HOME || '', 'Library/Preferences/com.apple.HIToolbox.plist'), 'AppleCurrentKeyboardLayoutInputSourceID']);
      const m = /\.([A-Za-z-]+)"/.exec(out) || /\.([A-Za-z-]+)$/.exec(out.trim());
      if (m) return { layout: m[1].toLowerCase().replace(/[-_].*$/, ''), label: m[1], source: 'macOS' };
      const jxa = await run('osascript', ['-e', 'tell application "System Events" to get id of current keyboard layout']);
      return { layout: (jxa.trim().split('.').pop() || 'us').toLowerCase(), label: jxa.trim() || 'us', source: 'macOS' };
    }
    if (platform === 'win32') {
      const out = await run('powershell.exe', ['-NoProfile', '-Command', '(Get-WinUserLanguageList | Select-Object -First 1).LanguageTag']);
      const tag = out.trim() || 'en-US';
      return { layout: tag.toLowerCase(), label: tag, source: 'Windows' };
    }
    const out = await run('setxkbmap', ['-query']);
    const m = /layout:\s*([^\s]+)/.exec(out) || /x11\s+([^\s]+)/.exec(await run('localectl', ['status']));
    const layout = (m ? m[1] : process.env.XKB_DEFAULT_LAYOUT || 'us').split(',')[0].toLowerCase();
    return { layout, label: layout, source: 'Linux' };
  } catch { return { layout: 'us', label: 'us', source: 'default' }; }
}

/** Pick a UI language from the computer's language when Oasis has it; otherwise English. */
function pickLanguage(systemLocales) {
  const list = []
    .concat(systemLocales || [])
    .map(l => String(l || '').toLowerCase().replace('_', '-'));
  const map = { pt: 'pt', ar: 'ar', he: 'he', iw: 'he', es: 'es', ru: 'ru', zh: 'zh', ja: 'ja', it: 'it', de: 'de', 'fr-mc': 'mc', fr: 'en', en: 'en' };
  for (const loc of list) {
    const base = loc.split('-')[0];
    if (loc === 'fr-mc') return 'mc';
    if (map[loc]) return map[loc];
    if (map[base]) return map[base];
  }
  return 'en';
}

function makeLogger(logFile) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const write = line => { try { fs.appendFileSync(logFile, line + '\n'); } catch { /* ignore */ } };
  return {
    file: logFile,
    info: msg => write(`[${new Date().toISOString()}] ${msg}`),
    error: (msg, err) => write(`[${new Date().toISOString()}] ERROR ${msg}${err ? ' :: ' + (err.stack || err.message || err) : ''}`),
    read: () => { try { return fs.readFileSync(logFile, 'utf8'); } catch { return ''; } },
  };
}

module.exports = { LANGS, RTL, keyboardLayout, pickLanguage, makeLogger };
