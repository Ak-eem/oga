// Tools the chat models may call. Google's own search needs a card on file,
// so these are the free ones that actually answer from Nigeria: Wikipedia for
// looking things up, a page reader for anything with a link, and TikTok.
//
// Safety: read_page goes through web.getText, which refuses private addresses,
// so a model cannot be talked into reading the router's admin page.
const web = require('./web');
const tiktok = require('./tiktok');

const UA = { 'user-agent': 'oga-bot/1.0 (WhatsApp assistant)', accept: 'application/json' };
const wiki = 'https://en.wikipedia.org/w/api.php';

// Wikipedia throttles bursts, and a throttled tool makes the bot hedge instead
// of answering. So: remember recent lookups, and give a 429 one more go.
const CACHE_FOR = 10 * 60 * 1000;
const cache = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function wikiGet(url) {
  try {
    return await web.getJSON(url, { headers: UA, timeout: 15000 });
  } catch (e) {
    if (!/429/.test(e.message)) throw e;
    await sleep(1200);
    return web.getJSON(url, { headers: UA, timeout: 15000 });
  }
}

async function wikipediaSearch(query) {
  const key = String(query).toLowerCase().trim();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_FOR) return hit.value;

  // No origin=*: that is for browsers, and it buys stricter rate limits.
  const url = `${wiki}?action=query&format=json&list=search&srlimit=4&srsearch=${encodeURIComponent(query)}`;
  const found = await wikiGet(url);
  const titles = ((found.query || {}).search || []).map((s) => s.title);
  if (!titles.length) return { found: false, note: 'Wikipedia has no article for that.' };

  // Summaries, not just titles: a title alone tells the model nothing.
  const more = await wikiGet(
    `${wiki}?action=query&format=json&prop=extracts&exintro=1&explaintext=1&titles=${encodeURIComponent(titles.join('|'))}`,
  );
  const pages = Object.values((more.query || {}).pages || {});
  const value = {
    found: true,
    results: pages.map((p) => ({ title: p.title, summary: String(p.extract || '').slice(0, 900) })),
  };
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function readPage(url) {
  const text = await web.getText(url, { timeout: 20000, headers: { 'user-agent': UA['user-agent'] } });
  const plain = String(text)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return { ok: false, note: 'That page had no readable text.' };
  return { ok: true, url, text: plain.slice(0, 6000) };
}

async function tiktokProfile(username) {
  const r = await tiktok.lookupProfile(String(username).replace(/^@+/, ''));
  if (r.status === 'notfound') return { found: false, note: 'No TikTok account with that username.' };
  if (r.status !== 'ok' && r.status !== 'private') return { found: false, note: 'TikTok would not answer.' };
  const p = r.profile;
  return {
    found: true, private: r.status === 'private',
    username: p.unique_id, name: p.nickname, verified: p.verified,
    followers: p.follower_count, following: p.following_count,
    likes: p.heart_count, videos: p.video_count, bio: p.signature,
  };
}

// What the model is told it can do.
const SPECS = [
  {
    type: 'function',
    function: {
      name: 'wikipedia_search',
      description: 'Look something up on Wikipedia: people, places, events, companies, definitions. Use this for facts you are unsure about rather than guessing.',
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'What to look up' } }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_page',
      description: 'Fetch a web page or API URL and read its text. Use when the user gives a link, or Wikipedia names a source worth reading.',
      parameters: { type: 'object', properties: { url: { type: 'string', description: 'Full http(s) URL' } }, required: ['url'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'tiktok_profile',
      description: 'Get live stats for a TikTok account by username: followers, likes, video count, bio, whether it is verified.',
      parameters: { type: 'object', properties: { username: { type: 'string', description: 'The username, without @' } }, required: ['username'] },
    },
  },
];

const RUNNERS = {
  wikipedia_search: (a) => wikipediaSearch(a.query),
  read_page: (a) => readPage(a.url),
  tiktok_profile: (a) => tiktokProfile(a.username),
};

// Run one call the model asked for. Never throws: a tool that fails tells the
// model why, so it can say so or try something else.
async function run(name, argsJson) {
  const fn = RUNNERS[name];
  if (!fn) return { error: `No tool called ${name}.` };
  let args = {};
  try { args = JSON.parse(argsJson || '{}'); } catch { return { error: 'Those arguments were not valid JSON.' }; }
  try { return await fn(args); } catch (e) { return { error: String(e.message || e).slice(0, 200) }; }
}

module.exports = { SPECS, run };
