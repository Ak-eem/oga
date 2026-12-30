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
    console.error('[search] failed:', e.message, e.message.includes('429') ? '(daily free searches used up)' : '');
    return [];
  }
}

module.exports = { webSearch, configured };
