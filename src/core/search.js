// Web search, through Google's Programmable Search API.
//
// Scraping a search engine does not work: every one of them answers a bot with
// a captcha, a refusal or an empty page. This API is meant to be called by
// programs, so it answers properly. Free tier: 100 searches a day.
//
// Off unless GOOGLE_SEARCH_KEY and GOOGLE_SEARCH_CX are set in .env. Every
// caller must cope with an empty list, for when it is off or out of searches.
const config = require('../../config');
const web = require('./web');

let warned = false;   // only complain about a dead key once per run

const API = 'https://www.googleapis.com/customsearch/v1';

const configured = () => !!(config.search.apiKey && config.search.cx);

// -> [{ link, title }]. Never throws: a search that fails is just no results.
async function webSearch(query, { count = 8 } = {}) {
  if (!configured() || !query) return [];
  const url = `${API}?key=${encodeURIComponent(config.search.apiKey)}`
    + `&cx=${encodeURIComponent(config.search.cx)}`
    + `&num=${Math.max(1, Math.min(10, count))}&q=${encodeURIComponent(query)}`;
  try {
    const j = await web.getJSON(url, { timeout: 15000 });
    return (j.items || []).map((i) => ({ link: i.link || '', title: i.title || '' }));
  } catch (e) {
    // Never log the url: it carries the key. 429 = the daily 100 are used up.
    // A key that is refused stays refused: say so once, not on every lookup.
    const dead = e.message.includes('403');
    if (!dead || !warned) {
      console.error('[search] failed:', e.message,
        e.message.includes('429') ? '(daily free searches used up)'
          : dead ? '(key refused — web search is off; see .env.example)' : '');
    }
    if (dead) warned = true;
    return [];
  }
}

// Paths on each site that look like a username but aren't one.
const NOT_A_USER = {
  'instagram.com': ['p', 'reel', 'reels', 'explore', 'accounts', 'stories', 'tv', 'direct'],
  'x.com': ['i', 'home', 'search', 'hashtag', 'explore', 'settings', 'intent'],
  'twitter.com': ['i', 'home', 'search', 'hashtag', 'explore', 'settings', 'intent'],
  't.me': ['s', 'joinchat', 'share', 'proxy', 'addstickers'],
  'github.com': ['orgs', 'topics', 'features', 'about', 'pricing', 'search', 'collections',
    'sponsors', 'marketplace', 'explore', 'login', 'join', 'settings', 'apps'],
  'tiktok.com': ['tag', 'music', 'discover', 'foryou', 'explore', 'live', 'upload'],
};

// The username a web search gives first for a name on one site, or null.
// The first result is nearly always the person meant, which is why this beats
// guessing. Returns null when search is off or finds nothing usable.
async function findUsername(site, name) {
  if (!name) return null;
  const skip = NOT_A_USER[site] || [];
  const re = new RegExp(site.replace(/\./g, '\\.') + '\\/@?([A-Za-z0-9._-]{2,30})', 'i');
  for (const hit of await webSearch(`${name} site:${site}`)) {
    const m = String(hit.link).match(re);
    const user = m && m[1].replace(/[.\-_]+$/, '');
    if (user && !skip.includes(user.toLowerCase())) return user;
  }
  return null;
}

module.exports = { webSearch, findUsername, configured };
