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
    words.append(make('b', game.name), make('small', game.busy ? 'Downloading' : game.open ? 'Running' : game.waiting ? 'Waiting for the owner' : game.installed ? 'On this computer' : state.online ? 'Online' : 'Needs internet'));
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
  const canPlay = program ? game.installed : game.installed || state.online;
  el('play').textContent = game.open ? 'Running' : 'Play';
  el('play').disabled = !canPlay || !!game.busy || (program && game.open);
  el('stop').hidden = !game.open;
  el('install').hidden = game.id === 'casino' || (program && !game.files?.[state.system]);
  el('install').textContent = game.installed ? 'Update' : program ? 'Install' : 'Download for offline';
  el('install').disabled = !state.online || !!game.busy || game.open;
  el('uninstall').hidden = el('browse').hidden = el('verify').hidden = !game.installed || !!game.busy;
  el('verify').disabled = game.open;
  el('uninstall').disabled = game.open;
  el('status').textContent = game.busy
    || (game.id === 'casino' ? 'Online only' : game.installed ? 'Ready to play offline' : program && !game.files?.[state.system] ? 'Not made for this computer' : '');
  el('ownerBar').hidden = game.builtIn || !(state.owner || game.mine) || !state.online;
  el('allow').hidden = !state.owner || !game.waiting;
  el('note').textContent = note;
}

function drawPeople() {
  const rows = state.people.map(p => {
    const item = make('li', '', p.online ? 'on' : 'off');
    const words = make('span');
    words.append(make('b', p.name), make('small', p.online ? (p.playing ? `Playing ${p.playing}` : 'Online') : 'Offline'));
    const button = make('button', p.friend ? 'Remove' : 'Add');
    button.title = p.friend ? `Remove ${p.name} from your friends` : `Add ${p.name} as a friend`;
    button.onclick = () => act(p.friend ? 'unfriend' : 'friend', { name: p.name });
    item.append(make('i'), words, button);
    return item;
  });
  el('people').replaceChildren(...rows.length ? rows : [make('li', state.online ? 'No friends yet. Add one by name.' : 'Friends show when you are online.', 'empty')]);
}

function draw() {
  if (!state) return;
  el('door').hidden = !!state.account;
  el('shell').hidden = !state.account;
  if (!state.account) return;
  el('me').textContent = state.account.name + (state.owner ? ' (owner)' : '');
  el('connection').textContent = state.online ? 'Online' : 'Offline';
  el('connection').className = state.online ? 'on' : 'off';
  el('version').textContent = 'Version ' + state.version;
  el('update').textContent = state.update.busy ? 'Updating' : state.update.version ? `Update to ${state.update.version}` : 'Check for updates';
  el('update').className = state.update.version ? 'main' : '';
  el('update').disabled = state.update.busy;
  drawList();
  drawGame();
  drawPeople();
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
el('friendForm').onsubmit = async e => {
  e.preventDefault();
  if (!el('friendName').value.trim()) return;
  const next = await act('friend', { name: el('friendName').value });
  if (next && !next.error) el('friendName').value = '';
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
