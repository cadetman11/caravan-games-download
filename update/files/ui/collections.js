'use strict';
/* Smart collections: which games belong to a view, how many there are, and the saved views on Home.
   Plain functions so the launcher page and the tests use the same rules. */
(function (root) {
  const DEFAULTS = [
    { id: 'all', rule: 'all' },
    { id: 'installed', rule: 'installed' },
    { id: 'controller', rule: 'controller' },
    { id: 'deck', rule: 'deck' },
    { id: 'playtime', rule: 'playtime', value: 60 },
    { id: 'pc', rule: 'source', value: 'oasis' },
    { id: 'steam', rule: 'source', value: 'steam' },
  ];
  const EXTERNAL_SOURCES = ['steam', 'epic', 'gog', 'itch', 'standalone'];

  function matchRule(g, rule, value) {
    const v = String(value || '').toLowerCase().trim();
    switch (rule) {
      case 'all': return true;
      case 'installed': return !!g.installed;
      case 'controller': return ['full', 'partial'].includes(g.controllerSupport);
      case 'deck': return ['verified', 'playable'].includes(g.steamDeck);
      case 'playtime': return (Number(g.seconds) || 0) >= (Number(value) || 0) * 60;
      case 'tag': return (g.tags || []).some(x => String(x).toLowerCase().includes(v));
      case 'source':
        if (v === 'oasis') return (g.kind === 'store' || g.kind === 'web' || g.kind === 'program' || g.kind === 'upcoming' || !!g.builtIn) && !EXTERNAL_SOURCES.includes(g.source);
        return g.source === v || (g.tags || []).some(x => String(x).toLowerCase() === v);
      default: return true;
    }
  }

  /** Turn a filter id ("all", "tag:Racing", "smart:0") into its rule and value. */
  function ruleFor(filter, customs) {
    const f = String(filter || 'all');
    if (f.startsWith('tag:')) return { rule: 'tag', value: f.slice(4) };
    if (f.startsWith('smart:')) {
      const c = (customs || [])[Number(f.slice(6))];
      if (c) return { rule: c.rule, value: c.value || '' };
    }
    const d = DEFAULTS.find(x => x.id === f);
    return d ? { rule: d.rule, value: d.value || '' } : { rule: 'all', value: '' };
  }

  function filterGames(games, filter, customs) {
    const { rule, value } = ruleFor(filter, customs);
    return (games || []).filter(g => matchRule(g, rule, value));
  }

  function countFor(games, filter, customs) {
    return filterGames(games, filter, customs).length;
  }

  /** The views shown on Home: Installed, Controller ready, then every saved collection. */
  function savedViews(games, customs) {
    const views = [
      { key: 'installed', nameKey: 'library.col.installed', count: countFor(games, 'installed', customs) },
      { key: 'controller', nameKey: 'library.col.controller', count: countFor(games, 'controller', customs) },
      { key: 'playtime', nameKey: 'library.col.playtime', count: countFor(games, 'playtime', customs) },
    ];
    (customs || []).forEach((c, i) => {
      if (!c || !c.name) return;
      views.push({ key: 'smart:' + i, name: String(c.name), count: countFor(games, 'smart:' + i, customs) });
    });
    return views;
  }

  const api = { DEFAULTS, matchRule, ruleFor, filterGames, countFor, savedViews };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OasisCollections = api;
})(typeof window !== 'undefined' ? window : globalThis);
