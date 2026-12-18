'use strict';
/* Download manager for Oasis: a queue with one active download, pause and resume (HTTP Range),
   a speed limit, and a saved list that survives a restart. */
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const sleep = ms => new Promise(r => setTimeout(r, ms));
/* Every download error shown to a player is a plain sentence. */
function plainDownloadError(e) {
  const msg = String((e && e.message) || e || '').trim();
  if (!msg) return 'The download failed. Check your internet and try again.';
  if (/^The download (failed|stopped early|is too big)/.test(msg)) return msg;
  if (/ENOSPC|EACCES|EPERM|EROFS|ENOENT/.test(msg)) return 'The download could not be saved on this computer. Check free disk space and try again.';
  if (/abort/i.test(msg)) return 'The download stopped. Try again.';
  return 'No connection to the download server. Check your internet and try again.';
}

class Downloads extends EventEmitter {
  /** @param {{dir:string, listFile:string, fetchImpl:Function, speedLimitKB?:number, maxBytes?:number}} opts */
  constructor(opts) {
    super();
    this.dir = opts.dir;
    this.listFile = opts.listFile;
    this.fetch = opts.fetchImpl;
    this.speedLimitKB = Number(opts.speedLimitKB) || 0;
    this.maxBytes = Number(opts.maxBytes) || 8e9;
    this.jobs = [];
    this.active = null;
    this.controllers = new Map();
    fs.mkdirSync(this.dir, { recursive: true });
    this.load();
  }
  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.listFile, 'utf8'));
      this.jobs = (Array.isArray(saved.jobs) ? saved.jobs : []).map(j => ({
        ...j, state: j.state === 'downloading' ? 'paused' : j.state, speed: 0,
      }));
    } catch { this.jobs = []; }
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.listFile), { recursive: true });
      fs.writeFileSync(this.listFile, JSON.stringify({ jobs: this.jobs }, null, 0));
    } catch { /* disk full or similar: the UI still shows the job */ }
  }
  list() { return this.jobs.map(j => ({ ...j })); }
  get(id) { return this.jobs.find(j => j.id === id); }
  setSpeedLimit(kb) { this.speedLimitKB = Math.max(0, Number(kb) || 0); this.emit('change'); }
  /** Add a job. The same game already queued is returned as it is. */
  add(input) {
    const existing = this.jobs.find(j => j.id === input.id && !['done', 'error', 'cancelled'].includes(j.state));
    if (existing) return existing;
    const job = {
      id: input.id, gameId: input.gameId || input.id, name: input.name || input.gameId, url: input.url, kind: input.kind || '',
      target: input.target || '', extra: input.extra || {}, state: 'queued', received: Number(input.received) || 0, total: Number(input.total) || 0,
      speed: 0, error: '', file: input.file || this.fileName(input), addedAt: Date.now(), doneAt: 0, pausedAt: 0, version: input.version || '',
    };
    this.jobs = this.jobs.filter(j => !(j.id === job.id && ['done', 'error', 'cancelled'].includes(j.state)));
    this.jobs.push(job);
    this.save(); this.emit('change'); this.pump();
    return job;
  }
  fileName(job) {
    const safe = s => String(s).replace(/[^a-z0-9._-]+/gi, '_').slice(0, 80);
    let ext = '';
    try { ext = path.extname(new URL(job.url).pathname); } catch { /* opaque id */ }
    if (!ext || ext.length > 8) {
      ext = ({ dmg: '.dmg', exe: '.exe', msi: '.msi', zip: '.zip', tarxz: '.tar.xz', targz: '.tar.gz', tarbz2: '.tar.bz2', appimage: '.AppImage', deb: '.deb', 'installer-sh': '.sh' })[job.kind] || '.bin';
    }
    return path.join(this.dir, safe(job.id) + ext);
  }
  pause(id) {
    const job = this.get(id);
    if (!job) return;
    if (job.state === 'downloading') {
      job.state = 'paused'; job.pausedAt = Date.now();
      const c = this.controllers.get(id);
      if (c) c.abort();
    } else if (job.state === 'queued') job.state = 'paused';
    this.save(); this.emit('change');
    if (!this.active) this.pump();
  }
  resume(id) {
    const job = this.get(id);
    if (!job || !['paused', 'error'].includes(job.state)) return;
    job.state = 'queued'; job.error = '';
    this.save(); this.emit('change'); this.pump();
  }
  cancel(id) {
    const job = this.get(id);
    if (!job) return;
    const c = this.controllers.get(id);
    if (c) c.abort();
    job.state = 'cancelled';
    this.jobs = this.jobs.filter(j => j.id !== id);
    try { if (job.file) fs.rmSync(job.file, { force: true }); } catch { /* ignore */ }
    this.save(); this.emit('change');
    if (!this.active) this.pump();
  }
  remove(id) {
    const job = this.get(id);
    if (job && job.state === 'downloading') return this.cancel(id);
    this.jobs = this.jobs.filter(j => j.id !== id);
    this.save(); this.emit('change');
  }
  /** Pause the active download and every waiting one. */
  pauseAll() {
    for (const job of this.jobs) {
      if (job.state === 'downloading') {
        job.state = 'paused'; job.pausedAt = Date.now();
        const c = this.controllers.get(job.id);
        if (c) c.abort();
      } else if (job.state === 'queued') job.state = 'paused';
    }
    this.save(); this.emit('change');
  }
  /** Put every paused download back in the queue, in the order they were added. */
  resumeAll() {
    const paused = this.jobs.filter(j => j.state === 'paused').sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
    for (const job of paused) { job.state = 'queued'; job.error = ''; }
    this.save(); this.emit('change');
    this.pump();
    return paused.length;
  }
  /** Remove finished and failed jobs from the list. */
  clearFinished() {
    const before = this.jobs.length;
    this.jobs = this.jobs.filter(j => !['done', 'error'].includes(j.state));
    if (this.jobs.length !== before) { this.save(); this.emit('change'); }
    return before - this.jobs.length;
  }
  async pump() {
    if (this.active) return;
    const next = this.jobs.find(j => j.state === 'queued');
    if (!next) return;
    this.active = next.id;
    this.run(next).catch(() => {}).finally(() => {
      this.active = null;
      if (this.jobs.some(j => j.state === 'queued')) setTimeout(() => this.pump(), 50);
    });
  }
  async run(job) {
    job.state = 'downloading'; job.error = ''; job.speed = 0;
    this.emit('change');
    const controller = new AbortController();
    this.controllers.set(job.id, controller);
    let out = null;
    try {
      fs.mkdirSync(path.dirname(job.file), { recursive: true });
      let have = 0;
      try { have = fs.statSync(job.file).size; } catch { have = 0; }
      if (have > 0 && job.received && have !== job.received) have = job.received;   // keep what we trust
      if (job.total && have > job.total) have = 0;
      const headers = {};
      if (have > 0) headers.Range = `bytes=${have}-`;
      let reply;
      try {
        reply = await this.fetch(job.url, { headers, cache: 'no-store', redirect: 'follow', signal: controller.signal });
      } catch (e) {
        if (controller.signal.aborted) throw Object.assign(new Error('paused'), { paused: true });
        // Some hosts refuse Range. Start again from zero if a partial file is in the way.
        if (have > 0) { fs.rmSync(job.file, { force: true }); have = 0; job.received = 0; reply = await this.fetch(job.url, { cache: 'no-store', redirect: 'follow', signal: controller.signal }); }
        else throw e;
      }
      if (reply.status === 416) { // already complete
        job.state = 'done'; job.received = fs.statSync(job.file).size; job.total = job.received; job.doneAt = Date.now();
        this.save(); this.emit('change'); this.emit('done', { ...job }); return;
      }
      if (!reply.ok) throw new Error(`The download failed (HTTP ${reply.status}).`);
      const resumed = reply.status === 206 && have > 0;
      job.resumed = resumed;
      if (!resumed && have > 0) { have = 0; job.received = 0; }
      const len = Number(reply.headers.get('content-length')) || 0;
      job.total = resumed ? have + len : len;
      out = fs.openSync(job.file, resumed ? 'a' : 'w');
      let received = have, windowStart = Date.now(), windowBytes = 0;
      const reader = reply.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        if (received + value.length > this.maxBytes) throw new Error('The download is too big.');
        fs.writeSync(out, value);
        received += value.length; windowBytes += value.length; job.received = received;
        if (Date.now() - windowStart >= 400) {
          job.speed = Math.round(windowBytes / ((Date.now() - windowStart) / 1000));
          windowStart = Date.now(); windowBytes = 0;
          this.emit('change');
        }
        if (this.speedLimitKB > 0) {
          const want = (received - (job.resumed ? have : 0)) / (this.speedLimitKB * 1024) * 1000;
          const spent = Date.now() - (job._startedAt || (job._startedAt = Date.now()));
          if (want > spent) await sleep(Math.min(2000, want - spent));
        }
      }
      fs.closeSync(out); out = null;
      if (job.total && received !== job.total) throw new Error(`The download stopped early (${received} of ${job.total} bytes).`);
      if (!job.total) job.total = received;
      job.state = 'done'; job.doneAt = Date.now(); job.speed = 0; job._startedAt = 0;
      this.save(); this.emit('change'); this.emit('done', { ...job });
    } catch (e) {
      if (out !== null) { try { fs.closeSync(out); } catch { /* closed */ } }
      if (controller.signal.aborted || job.state === 'paused' || job.state === 'cancelled') {
        job.speed = 0;
        if (job.state !== 'cancelled') job.state = 'paused';
      } else {
        job.state = 'error'; job.error = plainDownloadError(e); job.speed = 0;
      }
      this.save(); this.emit('change');
    } finally {
      this.controllers.delete(job.id);
      job._startedAt = 0;
    }
  }
}
module.exports = { Downloads };
