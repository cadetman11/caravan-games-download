// Points the big button at the file for the visitor's computer. Without this it goes to the list of downloads.
(() => {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|Android|Mobile/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    document.getElementById('getNote').textContent = 'The launcher is for computers. Open this page on one.';
    return;
  }
  const os = /Windows/.test(ua) ? 'windows' : /Macintosh/.test(ua) ? 'mac' : /Linux/.test(ua) ? 'linux' : '';
  const card = os && document.querySelector(`[data-os="${os}"]`);
  if (!card) return;
  const name = card.querySelector('h3').textContent;
  const get = document.getElementById('get');
  get.href = card.querySelector('a').href;
  get.textContent = 'Download for ' + name;
  document.getElementById('getNote').textContent =
    `${card.querySelector('small').textContent}, free. ${name === 'Mac' ? 'Needs an Apple chip. ' : ''}Other computers are further down.`;
  card.classList.add('yours');
})();
