'use strict';
/* Oasis server address: clean it up and test it. Plain Node, no packages. */
const PUBLIC = 'https://caravan-game.onrender.com';

/** Turn what the player typed into an origin like http://127.0.0.1:8787, or null when it is not a server address. */
function normalize(value) {
  let s = String(value || '').trim();
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + s;
  try {
    const u = new URL(s);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    if (u.pathname && u.pathname !== '/') return null;
    return u.origin;
  } catch { return null; }
}

/** Ask the server for /healthz. Returns connected, wrong or offline, with a message key. */
async function test(fetchImpl, value, opts = {}) {
  const address = normalize(value);
  if (!address) return { ok: false, status: 'wrong', messageKey: 'settings.serverInvalid' };
  const publicDefault = opts.publicDefault || PUBLIC;
  const isPublicDefault = address === publicDefault;
  try {
    const reply = await fetchImpl(address + '/healthz', { cache: 'no-store', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(opts.timeout || 6000) });
    let data = {};
    try { data = await reply.json(); } catch { /* not JSON */ }
    if (reply.ok && data && data.service === 'oasis') return { ok: true, status: 'connected', address };
    if (isPublicDefault && reply.status === 404) return { ok: false, status: 'wrong', address, notDeployed: true, messageKey: 'settings.serverNotDeployed' };
    return { ok: false, status: 'wrong', address, messageKey: 'settings.serverWrong' };
  } catch {
    return { ok: false, status: 'offline', address, messageKey: 'settings.serverOffline' };
  }
}

module.exports = { normalize, test, PUBLIC };
