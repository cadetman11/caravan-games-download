'use strict';
// Draws what the app says. Everything typed by other people goes in as text, never as HTML.
const el = id => document.getElementById(id);
let state = null, chosen = 'jerusalem', note = '';

const make = (tag, text, cls) => { const node = document.createElement(tag); if (text) node.textContent = text; if (cls) node.className = cls; return node; };
const current = () => state.games.find(g => g.id === chosen) || state.games[0];

function art(game) {
  const picture = game.art ? `art/${game.art}` : game.picture;
  return picture && /^(art\/|https:\/\/)/.test(picture) ? picture : 'art/other.svg';
}

function drawList() {
  el('list').replaceChildren(...state.games.map(game => {
    const item = make('li');
    const button = make('button', '', game.id === current().id ? 'chosen' : '');
    const icon = make('img');
    icon.src = art(game);
    icon.alt = '';
    const words = make('span');
    words.append(make('b', game.name), make('small', game.busy ? 'Downloading' : game.open ? 'Running' : game.waiting ? 'Waiting for the owner' : game.installed && (!game.needsNet || state.online) ? 'On this computer' : state.online ? 'Online' : 'Needs internet'));
    button.append(icon, words);
    button.onclick = () => { chosen = game.id; note = ''; draw(); };
    item.append(button);
    return item;
  }));
}

function drawGame() {
  const game = current(), program = game.kind === 'program';
  const picture = el('hero').querySelector('img') || el('hero').appendChild(make('img'));
  if (picture.getAttribute('src') !== art(game)) picture.src = art(game);
  picture.alt = '';
  el('title').textContent = game.name;
  el('blurb').textContent = game.blurb || '';
  el('by').textContent = game.builtIn || !game.by ? '' : `Added by ${game.by}`;
  const canPlay = program ? game.installed : state.online || (game.installed && !game.needsNet);
  el('play').textContent = game.open ? 'Running' : 'Play';
  el('play').disabled = !canPlay || !!game.busy || (program && game.open);
  el('stop').hidden = !game.open;
  el('install').hidden = program && !game.files?.[state.system];
  el('install').textContent = game.installed ? 'Update' : program ? 'Install' : game.needsNet ? 'Download' : 'Download for offline';
  el('install').disabled = !state.online || !!game.busy || game.open;
  el('uninstall').hidden = el('browse').hidden = el('verify').hidden = !game.installed || !!game.busy;
  el('verify').disabled = game.open;
  el('uninstall').disabled = game.open;
  el('status').textContent = game.busy
    || (game.needsNet ? (game.installed ? 'On this computer. Playing needs the internet' : 'Plays online') : game.installed ? 'Ready to play offline' : program && !game.files?.[state.system] ? 'Not made for this computer' : '');
  if (!game.busy && time(game.seconds)) el('status').textContent = [el('status').textContent, `${time(game.seconds)} played`].filter(Boolean).join(' · ');
  el('ownerBar').hidden = game.builtIn || !(state.owner || game.mine) || !state.online;
  el('allow').hidden = !state.owner || !game.waiting;
  el('note').textContent = note;
}

const time = s => (s < 60 ? '' : s < 3600 ? `${Math.floor(s / 60)} min` : `${(s / 3600).toFixed(1)} hours`);

/** A person's picture, or the first letter of their name. */
function avatar(name, face) {
  const node = make('span', face ? '' : name.slice(0, 1).toUpperCase(), 'face');
  if (face) {
    const img = make('img');
    img.src = face;
    img.alt = '';
    node.append(img);
  }
  return node;
}

function button(text, title, click, cls) {
  const node = make('button', text, cls);
  node.type = 'button';
  node.title = title;
  node.onclick = click;
  return node;
}

function row(p) {
  const item = make('li', '', p.online ? 'on' : 'off');
  const picture = avatar(p.name, p.face);
  picture.append(make('i'));
  const words = make('span', '', 'words');
  const doing = p.online ? (p.playing ? `Playing ${p.playing}` : 'Online') : 'Offline';
  const about = p.addedYou && !p.friend ? 'Added you' : p.friend && !p.addedYou ? 'Has not added you yet' : doing;
  words.append(make('b', p.name), make('small', [about, time(p.seconds)].filter(Boolean).join(' · ')));
  item.append(picture, words);
  if ((p.friend && p.addedYou) || p.unread)
    item.append(button(p.unread ? `Message (${p.unread})` : 'Message', `Messages with ${p.name}`, () => openChat(p.name), p.unread ? 'main keep' : 'keep'));
  item.append(p.friend ? button('Remove', `Remove ${p.name} from your friends`, () => act('unfriend', { name: p.name }))
    : button(p.addedYou ? 'Add back' : 'Add', `Add ${p.name} as a friend`, () => act('friend', { name: p.name }), 'keep'));
  return item;
}

function drawPeople() {
  const searching = el('friendName').value.trim().length >= 2 && !!state.found;
  el('results').hidden = !searching;
  el('found').replaceChildren(...!searching ? [] : state.found.length ? state.found.map(row) : [make('li', 'Nobody by that name yet.', 'empty')]);
  el('people').replaceChildren(...state.people.length ? state.people.map(row)
    : [make('li', state.online ? 'No friends yet. Search for someone above.' : 'Friends show when you are online.', 'empty')]);
}

function drawProfile() {
  el('myFace').replaceChildren(avatar(state.account.name, state.account.face));
  el('myName').textContent = state.account.name;
  el('removePicture').hidden = !state.account.face;
  el('choosePicture').disabled = el('removePicture').disabled = !state.online;
  const rows = state.games.filter(g => g.seconds >= 60).sort((a, b) => b.seconds - a.seconds).map(g => {
    const item = make('li');
    item.append(make('span', g.name), make('b', time(g.seconds)));
    return item;
  });
  el('hours').replaceChildren(...rows.length ? rows : [make('li', 'Play a game from here and the time is counted.', 'empty')]);
}

let drawnChat = '';
function drawChat() {
  if (!el('chat').open) return;
  const talk = state.chat;
  el('chatName').textContent = state.chatWith;
  const key = JSON.stringify(talk);
  if (key === drawnChat) return;
  drawnChat = key;
  el('chatFace').replaceChildren(avatar(state.chatWith, talk?.face));
  const list = el('messages');
  list.replaceChildren(...!talk ? [make('li', 'Loading', 'empty')] : talk.messages.length ? talk.messages.map(m => {
    const item = make('li', '', m.mine ? 'mine' : 'theirs');
    item.append(make('p', m.text), make('small', new Date(m.at * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })));
    return item;
  }) : [make('li', 'No messages yet. Say hello.', 'empty')]);
  list.scrollTop = list.scrollHeight;
  el('chatText').disabled = !!talk && !talk.pals;
  el('chatText').placeholder = talk && !talk.pals ? 'You both need to have added each other' : 'Write a message';
}

function openChat(name) {
  drawnChat = '';
  el('chatNote').textContent = '';
  el('chatText').value = '';
  el('chat').showModal();
  act('openChat', { name });
}

function draw() {
  if (!state) return;
  el('door').hidden = !!state.account;
  el('shell').hidden = !state.account;
  if (!state.account) return;
  el('me').replaceChildren(avatar(state.account.name, state.account.face), make('span', state.account.name + (state.owner ? ' (owner)' : '')));
  el('connection').textContent = state.online ? 'Online' : 'Offline';
  el('connection').className = state.online ? 'on' : 'off';
  el('version').textContent = 'Version ' + state.version;
  el('update').textContent = state.update.busy ? 'Updating' : state.update.version ? `Update to ${state.update.version}` : 'Check for updates';
  el('update').className = state.update.version ? 'main' : '';
  el('update').disabled = state.update.busy;
  drawList();
  drawGame();
  drawPeople();
  drawProfile();
  drawChat();
}

async function act(what, details) {
  note = '';
  const next = await window.caravan.do(what, details);
  if (next) { state = next; note = next.error || next.said || ''; draw(); }
  return next;
}

el('signForm').onsubmit = async e => {
  e.preventDefault();
  el('signButton').disabled = true;
  el('doorNote').textContent = 'Signing in. The first time can take a minute.';
  const next = await act('signIn', { name: el('name').value, password: el('password').value, newPassword: el('fresh').value });
  el('signButton').disabled = false;
  el('doorNote').textContent = next?.error || '';
  if (next?.upgrade) { el('fresh').hidden = false; el('fresh').focus(); }
  else if (next && !next.error) { el('password').value = el('fresh').value = ''; el('fresh').hidden = true; }
};
el('signOut').onclick = () => act('signOut');
el('play').onclick = () => act('play', { id: current().id });
el('stop').onclick = () => act('stop', { id: current().id });
el('update').onclick = () => act(state.update.version ? 'takeUpdate' : 'checkUpdate');
el('install').onclick = () => act('install', { id: current().id });
el('browse').onclick = () => act('browse', { id: current().id });
el('verify').onclick = () => act('verify', { id: current().id });
el('uninstall').onclick = () => act('uninstall', { id: current().id });
el('allow').onclick = () => act('allowGame', { id: current().id });
el('drop').onclick = () => act('removeGame', { id: current().id });
let typing = 0;
el('friendName').oninput = () => {
  clearTimeout(typing);
  typing = setTimeout(() => act('search', { q: el('friendName').value }), 300);
  if (el('friendName').value.trim().length < 2) el('results').hidden = true;
};
el('friendForm').onsubmit = e => { e.preventDefault(); clearTimeout(typing); act('search', { q: el('friendName').value }); };

el('me').onclick = () => { el('profileNote').textContent = ''; el('profile').showModal(); };
el('profileClose').onclick = () => el('profile').close();
el('choosePicture').onclick = async () => { const next = await act('choosePicture'); el('profileNote').textContent = next?.error || ''; };
el('removePicture').onclick = () => act('removePicture');
el('chatClose').onclick = () => el('chat').close();
el('chat').onclose = () => act('closeChat');
el('chatForm').onsubmit = async e => {
  e.preventDefault();
  const text = el('chatText').value;
  if (!text.trim()) return;
  el('chatText').value = '';
  const next = await act('send', { text });
  el('chatNote').textContent = next?.error || '';
  if (next?.error && !el('chatText').value) el('chatText').value = text;   // not lost if it did not go
};

el('addButton').onclick = () => {
  el('addNote').textContent = '';
  el('kindRow').hidden = !state.owner;
  if (!state.owner) el('gKind').value = 'web';
  el('gKind').onchange();
  el('addWho').textContent = state.owner ? 'It appears for everyone right away.' : 'The owner looks at it first. Web games only.';
  el('adder').showModal();
};
el('gKind').onchange = () => {
  el('webFields').hidden = el('gKind').value !== 'web';
  el('programFields').hidden = el('gKind').value !== 'program';
};
el('addCancel').onclick = () => el('adder').close();
el('addForm').onsubmit = async e => {
  e.preventDefault();
  const v = id => el(id).value.trim();
  const game = { name: v('gName'), blurb: v('gBlurb'), picture: v('gPicture'), kind: v('gKind'), url: v('gUrl'),
    files: { win: v('winZip'), mac: v('macZip'), linux: v('linuxZip') }, run: { win: v('winRun'), mac: v('macRun'), linux: v('linuxRun') } };
  el('addSend').disabled = true;
  const next = await act('addGame', { game });
  el('addSend').disabled = false;
  if (next?.error) el('addNote').textContent = next.error;
  else { el('addForm').reset(); el('adder').close(); }
};

window.caravan.watch(next => { state = next; draw(); });
window.caravan.do('state').then(next => { state = next; draw(); });
