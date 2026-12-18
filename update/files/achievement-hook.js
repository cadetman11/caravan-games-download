'use strict';
/* Achievement hook. Games that Oasis starts get two environment variables:
     OASIS_ACHIEVEMENT_URL   http://127.0.0.1:<port>/<secret>/achievement
     OASIS_GAME_ID           the game's id in Oasis
   A game reports an achievement with a JSON POST: { "id": "first-boss", "label": "First boss", "detail": "optional" }.
   The label is shown as the game wrote it. Oasis never invents a reported achievement.
   The hook only listens on this computer (127.0.0.1) and needs the secret in the path. */
const http = require('http');
const crypto = require('crypto');

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const MAX_PER_GAME = 60;

function text(value, max) {
  return String(value === undefined || value === null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function cleanEntry(body) {
  const id = text(body.id, 80);
  const label = text(body.label, 80);
  if (!ID.test(id) || !label) return null;
  return { id, label, detail: text(body.detail, 160) };
}

function createHook({ load = () => ({}), save = () => {}, hasGame = () => true, log = () => {} } = {}) {
  const token = crypto.randomBytes(18).toString('hex');
  let server = null, port = 0;
  const store = () => {
    const data = load();
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  };
  function list(gameId) {
    const data = store()[gameId];
    return Array.isArray(data) ? data.map(x => ({ ...x })) : [];
  }
  function report(gameId, body) {
    if (!hasGame(gameId)) return { ok: false, error: 'Unknown game.' };
    const entry = cleanEntry(body || {});
    if (!entry) return { ok: false, error: 'Each achievement needs a short id and a label.' };
    const data = store();
    const have = Array.isArray(data[gameId]) ? data[gameId] : [];
    if (have.some(x => x && x.id === entry.id)) return { ok: true, already: true };
    if (have.length >= MAX_PER_GAME) return { ok: false, error: 'This game has reported enough achievements.' };
    have.push({ ...entry, at: Date.now() });
    data[gameId] = have;
    save(data);
    return { ok: true, already: false };
  }
  function readBody(req, limit = 4096) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('bad json')); } });
      req.on('error', reject);
    });
  }
  function start() {
    return new Promise(resolve => {
      if (server) return resolve(port);
      server = http.createServer(async (req, res) => {
        const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
        const p = String(req.url || '').split('?')[0];
        if (p === `/${token}/ping` && req.method === 'GET') return send(200, { ok: true, service: 'oasis-achievements' });
        if (p !== `/${token}/achievement`) return send(404, { ok: false, error: 'Not found.' });
        if (req.method !== 'POST') return send(405, { ok: false, error: 'Use POST.' });
        let body;
        try { body = await readBody(req); } catch { return send(400, { ok: false, error: 'Send a small JSON body.' }); }
        const game = text(body.game, 60);
        if (!game) return send(400, { ok: false, error: 'Add "game" with your Oasis game id.' });
        const r = report(game, body);
        return send(r.ok ? 200 : 400, r);
      });
      server.on('error', e => { log('achievement hook: ' + e.message); server = null; resolve(0); });
      server.listen(0, '127.0.0.1', () => { port = server.address().port; resolve(port); });
    });
  }
  function close() {
    if (server) { try { server.close(); } catch { /* ignore */ } server = null; port = 0; }
  }
  return { start, close, report, list, token, port: () => port, url: () => (port ? `http://127.0.0.1:${port}/${token}/achievement` : '') };
}

module.exports = { createHook, cleanEntry, ID, MAX_PER_GAME };
