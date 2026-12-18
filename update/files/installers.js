'use strict';
/* Installing and starting store downloads: .dmg on Mac, .exe/.msi on Windows, AppImage/.deb/Flatpak/archives on Linux. */
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { inside, SYSTEM } = require('./games');

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: opts.timeout || 180000, maxBuffer: 1e7, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd}: ${String(stderr || err.message).trim().slice(0, 300)}`));
      else resolve(String(stdout || ''));
    });
  });
}

const ARCHIVES = { zip: 'zip', tarxz: 'tar', targz: 'tar', tarbz2: 'tar' };
const INSTALLERS = { dmg: 'dmg', exe: 'exe', msi: 'msi', deb: 'deb', 'installer-sh': 'sh' };

async function extract(kind, archive, folder) {
  fs.mkdirSync(folder, { recursive: true });
  if (ARCHIVES[kind] === 'zip') {
    if (SYSTEM === 'mac') return run('/usr/bin/ditto', ['-x', '-k', archive, folder]);
    if (SYSTEM === 'win') return run('tar', ['-xf', archive, '-C', folder]);
    return run('unzip', ['-q', '-o', archive, '-d', folder]);
  }
  return run('tar', ['-xf', archive, '-C', folder]);
}

/** Open a downloaded installer the way each system expects. Returns what happened. */
async function openInstaller(kind, file) {
  if (kind === 'dmg') {
    if (SYSTEM !== 'mac') return { opened: false, error: 'A .dmg file only opens on a Mac.' };
    const plist = await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-noverify', '-plist', file]);
    const mount = (/<key>mount-point<\/key>\s*<string>([^<]+)<\/string>/.exec(plist) || [])[1];
    let copied = '';
    if (mount) {
      try {
        const app = fs.readdirSync(mount).find(n => n.endsWith('.app'));
        if (app) {
          const destDir = fs.existsSync('/Applications') && fs.accessSync ? (() => { try { fs.accessSync('/Applications', fs.constants.W_OK); return '/Applications'; } catch { return path.join(process.env.HOME, 'Applications'); } })() : path.join(process.env.HOME, 'Applications');
          fs.mkdirSync(destDir, { recursive: true });
          const dest = path.join(destDir, app);
          fs.rmSync(dest, { recursive: true, force: true });
          fs.cpSync(path.join(mount, app), dest, { recursive: true });
          copied = dest;
        }
      } catch { /* fall back to opening the disk image for the user */ }
      if (copied) { await run('/usr/bin/hdiutil', ['detach', mount, '-quiet']).catch(() => {}); return { opened: true, installed: copied }; }
    }
    await run('/usr/bin/open', [file]).catch(() => {});
    return { opened: true, note: 'The disk image is open. Drag the game onto Applications.' };
  }
  if (kind === 'exe' || kind === 'msi') {
    if (SYSTEM !== 'win') return { opened: false, error: 'A Windows installer only opens on Windows.' };
    if (kind === 'msi') spawn('msiexec.exe', ['/i', file], { detached: true, stdio: 'ignore' }).unref();
    else spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
    return { opened: true, note: 'The installer is open. Follow its steps.' };
  }
  if (kind === 'deb') {
    if (SYSTEM !== 'linux') return { opened: false, error: 'A .deb package only installs on Linux.' };
    try { await run('pkexec', ['dpkg', '-i', file], { timeout: 300000 }); return { opened: true, installed: true }; }
    catch (e) { return { opened: false, error: 'Could not install the package: ' + e.message }; }
  }
  if (kind === 'installer-sh') {
    if (SYSTEM === 'win') return { opened: false, error: 'This installer is for Linux or Mac.' };
    fs.chmodSync(file, 0o755);
    spawn(file, [], { detached: true, stdio: 'ignore', cwd: path.dirname(file) }).unref();
    return { opened: true, note: 'The installer is open. Follow its steps.' };
  }
  return { opened: false, error: 'This kind of file cannot be opened as an installer.' };
}

/** Flatpak from Flathub, for store games whose authors publish on Linux only that way. */
async function flatpakInstall(ref) {
  if (SYSTEM !== 'linux') throw new Error('Flatpak games install on Linux only.');
  await run('flatpak', ['install', '-y', '--noninteractive', 'flathub', ref], { timeout: 900000 });
  return { installed: true, run: { type: 'flatpak', ref } };
}

/** Make an AppImage or archive ready to start from the game folder. */
async function prepareArchive(job, folder, game, log) {
  if (job.kind === 'appimage') {
    fs.mkdirSync(folder, { recursive: true });
    const name = (game.slug || game.id).replace(/[^a-z0-9-]/gi, '') + '.AppImage';
    const dest = path.join(folder, name);
    fs.copyFileSync(job.file, dest);
    fs.chmodSync(dest, 0o755);
    return { type: 'run', file: dest, args: [], display: 'AppImage' };
  }
  if (ARCHIVES[job.kind]) {
    await extract(job.kind, job.file, folder);
    const exe = findExecutable(folder, SYSTEM, game.name, log);
    if (!exe) throw new Error(`No program to start was found inside ${path.basename(job.file)}.`);
    return exe;
  }
  return null;
}

/** Look in an unpacked game folder for the file that starts the game. */
function findExecutable(folder, system = SYSTEM, gameName = '', log) {
  const files = [];
  const walk = (dir, depth) => {
    if (depth > 5 || files.length > 4000) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (system === 'mac' && e.name.endsWith('.app')) files.push({ full, app: true, depth, name: e.name });
        else if (!['__MACOSX', 'node_modules', '.git'].includes(e.name)) walk(full, depth + 1);
      } else if (e.isFile()) {
        let mode = 0; try { mode = fs.statSync(full).mode; } catch { /* ignore */ }
        files.push({ full, depth, name: e.name, exec: !!(mode & 0o111) || /\.(exe|bat|cmd|sh|AppImage|x86_64|run)$/i.test(e.name) });
      }
    }
  };
  walk(folder, 0);
  const bad = /(unins|uninstall|readme|license|licence|crash|setup|installer|\.so(\.|$)|\.dll$|\.dat$|\.pak$|\.pdb$|\.desktop$|\.txt$|\.md$|\.png$|\.jpg$|\.ico$|\.icns$|\.html?$|\.json$)/i;
  const score = f => {
    let s = 0;
    const n = f.name.toLowerCase(), g = String(gameName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (f.app) s += 50;
    if (bad.test(f.name)) s -= 100;
    if (system === 'win' && /\.exe$/i.test(f.name)) s += 20;
    if (system === 'linux' && f.exec && !/\.(sh)$/i.test(f.name)) s += 25;
    if (system === 'linux' && /\b(run|launch|start)(\.sh)?$/i.test(n)) s += 15;
    if (system === 'mac' && f.exec && !f.name.endsWith('.app')) s += 5;
    if (g && n.replace(/[^a-z0-9]/g, '').includes(g.slice(0, Math.min(6, g.length)))) s += 12;
    s -= f.depth * 3;
    if (/^(start|play|run|launch|game)\.(sh|exe|bat)$/i.test(n)) s += 8;
    return s;
  };
  const good = files.filter(f => f.app || f.exec).sort((a, b) => score(b) - score(a));
  const best = good[0];
  if (!best || score(best) <= 0) {
    log && log(`findExecutable: nothing good in ${folder}; saw ${files.slice(0, 5).map(f => f.name).join(', ')}`);
    return null;
  }
  if (best.app) return { type: 'app', file: best.full, args: [] };
  return { type: 'run', file: best.full, args: [] };
}

module.exports = { extract, openInstaller, flatpakInstall, prepareArchive, findExecutable, ARCHIVES, INSTALLERS };
