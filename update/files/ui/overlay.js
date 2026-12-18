'use strict';
/* Lightweight Oasis overlay page: browser, achievements, notepad, FPS and friends chat. */
const $ = id => document.getElementById(id);
const api = window.oasisOverlay;
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };
let st = { people: [], account: null, overlay: {} }, chatting = '', messages = [], saved = 0;

function showTab(name) {
  for (const x of $('tabs').querySelectorAll('button')) x.classList.toggle('on', x.dataset.tab === name);
  for (const s of document.querySelectorAll('.tab')) s.classList.toggle('on', s.id === 'tab-' + name);
  if (name === 'browser') openWeb();
  if (name === 'achievements') drawAchievements();
  if (name === 'friends') { loadFriends(); if (chatting) loadChat(); }
}
for (const b of $('tabs').querySelectorAll('button')) b.onclick = () => showTab(b.dataset.tab);
$('hide').onclick = () => api.do('hide');

/* browser panel */
function openWeb() {
  const web = $('web');
  if (web.getAttribute('src') === 'about:blank' && !window.__webOpened) {
    window.__webOpened = true;
    web.src = $('urlInput').value;
  }
}
$('urlForm').onsubmit = e => {
  e.preventDefault();
  const u = $('urlInput').value.trim();
  if (!/^https?:\/\//i.test(u)) { $('webNote').textContent = 'Enter a web address that starts with https://'; return; }
  $('webNote').textContent = '';
  $('web').src = u;
  window.__webOpened = true;
};
$('urlOpen').onclick = () => { const u = $('urlInput').value.trim(); if (/^https?:\/\//i.test(u)) api.do('openExternal', { url: u }); };
$('webBack').onclick = () => { try { if ($('web').canGoBack()) $('web').goBack(); } catch { /* not ready */ } };
$('webForward').onclick = () => { try { if ($('web').canGoForward()) $('web').goForward(); } catch { /* not ready */ } };
$('webReload').onclick = () => { try { $('web').reload(); } catch { /* not ready */ } };
$('web').addEventListener('did-navigate', e => { if (e.url && e.url !== 'about:blank') $('urlInput').value = e.url; });
$('web').addEventListener('did-fail-load', e => {
  if (e.errorCode === -3) return;   // stopped on purpose
  $('webNote').textContent = 'That page did not load. Check the address and your internet.';
});
$('web').addEventListener('page-title-updated', e => { document.title = (e.title ? e.title + ' — ' : '') + 'Oasis Overlay'; });

/* notepad */
let noteTimer = 0;
$('note').addEventListener('input', () => {
  clearTimeout(noteTimer);
  $('noteState').textContent = 'Saving…';
  noteTimer = setTimeout(async () => {
    try { await api.do('noteSave', { text: $('note').value }); $('noteState').textContent = 'Saved'; }
    catch { $('noteState').textContent = 'The note could not be saved. Try again.'; }
  }, 400);
});
api.do('noteLoad').then(r => { if (r && typeof r.text === 'string') $('note').value = r.text; }).catch(() => {});

/* FPS counter (overlay window only) */
let frames = 0, last = performance.now();
function fpsLoop(now) {
  frames++;
  if (now - last >= 500) {
    const fps = Math.round(frames * 1000 / (now - last));
    frames = 0; last = now;
    $('fpsBig').textContent = fps;
    $('fpsBar').style.width = Math.min(100, fps / 120 * 100) + '%';
  }
  requestAnimationFrame(fpsLoop);
}
requestAnimationFrame(fpsLoop);

/* friends and chat */
function drawFriends() {
  const list = $('friendList');
  list.replaceChildren(...(st.people.length ? st.people.map(p => {
    const li = el('li');
    const b = el('button', p.name + (p.online ? ' · online' : ''), p.name === chatting ? 'on' : '');
    b.type = 'button';
    b.onclick = () => { chatting = p.name; $('chatHead').textContent = 'Chat with ' + p.name; $('chatError').textContent = ''; loadChat(); drawFriends(); };
    li.append(b); return li;
  }) : [el('li', st.account ? 'No friends yet. Add friends in Oasis.' : 'Sign in in Oasis to see friends.', 'small')]));
}
async function loadFriends() {
  try { const r = await api.do('friends'); if (r) { st.people = r.people || []; drawFriends(); } } catch { /* next refresh */ }
}
async function loadChat() {
  if (!chatting) return;
  try {
    const r = await api.do('chat', { name: chatting });
    messages = (r && r.messages) || [];
    $('chatError').textContent = (r && r.error) || '';
    $('chatMsgs').replaceChildren(...(messages.length ? messages.map(m => {
      const li = el('li', '', m.mine ? 'mine' : '');
      li.append(el('p', m.text));
      return li;
    }) : [el('li', 'No messages yet. Say hello.', 'small')]));
    $('chatMsgs').scrollTop = $('chatMsgs').scrollHeight;
  } catch { $('chatError').textContent = 'Chat could not load. Try again.'; }
}
$('chatForm').onsubmit = async e => {
  e.preventDefault();
  const text = $('chatInput').value.trim();
  if (!text || !chatting) return;
  $('chatInput').value = '';
  try {
    const r = await api.do('sendMessage', { name: chatting, text });
    if (r && r.error) { $('chatError').textContent = r.error; $('chatInput').value = text; }
    else $('chatError').textContent = '';
  } catch { $('chatError').textContent = 'The message was not sent. Try again.'; $('chatInput').value = text; }
  loadChat();
};

/* achievements */
const GAME_NAMES = { jerusalem: 'Arabian Nights', 'age-of-sail': 'Age of Sail' };
const DEFS = {
  jerusalem: [['pilgrim', 'Pilgrim picture', 10], ['knight', 'Knight of the Holy Sepulchre picture', 60], ['dome', 'Dome at Dusk background', 300]],
  'age-of-sail': [['deckhand', 'Deckhand picture', 5], ['captain', 'Captain picture', 60], ['tallship', 'Tall Ship at Sunset background', 180]],
  _default: [['explorer', 'Explorer picture', 30], ['veteran', 'Veteran picture', 180], ['horizon', 'Golden Horizon background', 600]],
};
async function drawAchievements() {
  let r = null;
  try { r = await api.do('achievements'); } catch { r = null; }
  if (!r) return;
  const box = $('achievements');
  box.replaceChildren();
  const playtime = r.playtime || {};
  const ids = Object.keys(playtime).filter(id => (playtime[id] || 0) > 0 || id === 'jerusalem');
  if (!ids.length) { box.append(el('p', 'Start a game to begin earning achievements.', 'small')); return; }
  for (const id of ids) {
    const mins = Math.floor((playtime[id] || 0) / 60);
    box.append(el('h3', (GAME_NAMES[id] || id) + ' — ' + mins + ' min'));
    for (const [item, label, need] of (DEFS[id] || DEFS._default)) {
      const done = mins >= need || (r.unlocked?.[id] || []).includes(item);
      const row = el('div', '', 'row');
      row.append(el('span', done ? '★' : '☆', 'done'), el('b', label), el('span', done ? 'Unlocked' : need + ' min needed', done ? 'done' : 'todo'));
      box.append(row);
    }
  }
}

api.watch(next => {
  if (!next) return;
  st = { ...st, ...next };
  $('safeBadge').textContent = next.overlay?.safeMode === false ? 'Always on top' : 'Safe mode';
  drawFriends();
  if (chatting) loadChat();
});
api.do('state').then(next => {
  if (!next) return;
  st = { ...st, ...next };
  $('safeBadge').textContent = next.overlay?.safeMode === false ? 'Always on top' : 'Safe mode';
  drawFriends(); loadFriends(); drawAchievements();
}).catch(() => { $('friendList').replaceChildren(el('li', 'Oasis could not load the overlay data.', 'small')); });
setInterval(() => { if (chatting) loadChat(); }, 3000);
