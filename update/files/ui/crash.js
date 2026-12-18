'use strict';
const el = id => document.getElementById(id);
let log = '';
window.oasisCrash.onInfo(info => {
  el('crashMessage').textContent = info.message || 'Something went wrong.';
  log = info.log || '';
  el('crashLog').textContent = log || 'No log was saved.';
});
el('copy').onclick = async () => {
  await window.oasisCrash.copy(log || el('crashLog').textContent);
  el('copied').textContent = 'The log is on your clipboard.';
};
el('close').onclick = () => window.close();
