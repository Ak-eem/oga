// Reads a public profile straight from TikTok's own profile page. The page
// embeds the profile as JSON, and says plainly when a handle does not exist,
// which the third-party APIs can't tell apart from being blocked.
const config = require('../../config');
const web = require('./web');
const db = require('./db');
const search = require('./search');

const NOT_FOUND = 10221;
const PRIVATE = 10222;
const EMBED = /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/;

// -> { status: 'ok' | 'private', profile } or { status: 'notfound' }.
// Throws when TikTok gave no clear answer (blocked, captcha, layout change), so
// "couldn't check" is never reported as "doesn't exist".
async function lookupOnce(handle) {
  const html = await web.getText(`https://www.tiktok.com/@${encodeURIComponent(handle)}`, {
    timeout: 20000, headers: { 'Accept-Language': 'en-US,en;q=0.9' },
  });
  const m = html.match(EMBED);
  if (!m) throw new Error('TikTok page had no profile data');
  const scope = JSON.parse(m[1]).__DEFAULT_SCOPE__ || {};
  const detail = scope['webapp.user-detail'];
  if (!detail) throw new Error('TikTok page had no profile data');
  if (detail.statusCode === NOT_FOUND) return { status: 'notfound' };

  const u = detail.userInfo && detail.userInfo.user;
  if (!u || !u.uniqueId) throw new Error(`TikTok status ${detail.statusCode}`);
  const s = detail.userInfo.stats || {};
  // heartCount overflows to a negative number on very big accounts; heart doesn't.
  const hearts = [s.heart, s.heartCount].filter((n) => Number(n) >= 0);
  return {
    status: detail.statusCode === PRIVATE || u.privateAccount ? 'private' : 'ok',
    profile: {
      // Never changes, even when they change their username — this is what
      // lets us recognise someone again after a rename.
      id: u.id || null,
      unique_id: u.uniqueId,
      nickname: u.nickname || '',
      verified: !!u.verified,
      follower_count: s.followerCount,
      following_count: s.followingCount,
      heart_count: hearts.length ? Math.max(...hearts) : null,
      video_count: s.videoCount,
      signature: u.signature || '',
      avatar: u.avatarLarger || u.avatarMedium || u.avatarThumb || null,
    },
  };
}

// TikTok serves an empty page when asked too fast; a short wait clears it.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function lookupProfile(handle) {
  try { return await lookupOnce(handle); }
  catch { await sleep(2000); return lookupOnce(handle); }
}

// --- Finding someone by name -------------------------------------------------
// TikTok's search needs a login, so we guess the likely handles, look each one
// up, and rank the real ones.
const MAX_GUESSES = 12;
const AT_ONCE = 2; // more than this and TikTok starts refusing

const plain = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const letters = (s) => plain(s).replace(/[^\p{L}\p{N}]/gu, '');

function guessHandles(name) {
  const words = plain(name).split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return [];
  const joins = (w) => [w.join(''), w.join('_'), w.join('.')];
  const base = words.join('');
  // Well-known people often hold a one-word handle (cristiano ronaldo -> @cristiano).
  const single = words.length > 1 ? words.filter((w) => w.length >= 4) : [];
  const out = [
    ...joins(words),
    ...single,
    ...joins(words.map((w) => w.replace(/(.)\1+/g, '$1'))), // "lamee" -> "lame"
    ...joins([...words].reverse()),
    `${base}official`, `real${base}`, `${base}_`, `${base}1`,
  ];
  return [...new Set(out)].filter((h) => /^[\w.]{2,24}$/.test(h)).slice(0, MAX_GUESSES);
}

// Who a language model thinks this name is. It knows creators by reputation,
// which plain letter-shuffling never will: "nasty blaq" is not a permutation of
// @nastyblaq to a regex, but it is obvious to anything that has read the web.
// Everything it says is treated as a guess and checked against TikTok after.
const AI_TIMEOUT = 25000;

async function aiHandles(name) {
  const ai = config.ai || {};
  if (!ai.apiKey) return [];
  try {
    const r = await fetch(`${ai.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(AI_TIMEOUT),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ai.apiKey}` },
      body: JSON.stringify({
        model: ai.model,
        temperature: 0,
        max_tokens: 400,
        ...(ai.reasoning ? { reasoning_effort: ai.reasoning } : {}),
        messages: [
          { role: 'system', content: 'You know TikTok creators worldwide, including Nigerian and African ones. Given a name or username, reply ONLY with a JSON array of up to 6 likely TikTok usernames (no @, no prose), most likely first. Include anyone who USED to go by that name before renaming, and their username now: people rename and strangers take the old handle.' },
          { role: 'user', content: String(name).slice(0, 80) },
        ],
      }),
    }).then((x) => x.json());
    const text = (((r.choices || [])[0] || {}).message || {}).content || '';
    const arr = text.match(/\[[\s\S]*?\]/);
    if (!arr) return [];
    return JSON.parse(arr[0])
      .filter((h) => typeof h === 'string' && /^[\w.]{2,24}$/.test(h))
      .slice(0, 6);
  } catch {
    return [];   // the model is a bonus, never a dependency
  }
}

// Last resort: let the model search the web. It is the only thing that finds
// a creator the model has not memorised — it found @sabinus1____ (1.4M) when
// nothing else could — but one search-heavy answer can burn a whole day's free
// Groq allowance, so it is rationed and every answer is kept forever.
const DEEP_KEY = 'tiktokDeep';      // name -> handles we already paid to learn
const DEEP_BUDGET_KEY = 'tiktokDeepDay';
// Measured, not guessed: one search-and-answer costs ~115k of Groq's 200k
// free daily tokens, so there is room for one a day and no more. Everything
// it learns is cached forever, so the same name never costs twice.
const DEEP_PER_DAY = 1;
const DEEP_TIMEOUT = 60000;

function deepBudget() {
  const today = new Date().toISOString().slice(0, 10);
  const b = db.setting(DEEP_BUDGET_KEY) || {};
  if (b.day !== today) return { day: today, used: 0 };
  return b;
}

async function deepHandles(name) {
  const ai = config.aiSearch || {};
  const key = plain(name);
  if (!ai.apiKey || !key) return [];

  const seen = db.setting(DEEP_KEY) || {};
  if (seen[key]) return seen[key];            // already paid for this one

  const budget = deepBudget();
  if (budget.used >= DEEP_PER_DAY) return [];
  db.setting(DEEP_BUDGET_KEY, { day: budget.day, used: budget.used + 1 });

  try {
    const r = await fetch(`${ai.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(DEEP_TIMEOUT),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ai.apiKey}` },
      body: JSON.stringify({
        model: ai.model,
        temperature: 0,
        max_tokens: 1200,
        tools: [{ type: 'browser_search' }],
        messages: [
          { role: 'system', content: 'Find a TikTok account. Run AT MOST 3 web searches, then answer immediately — do not keep verifying. The name given may be what someone is called, their username, or a username they have since abandoned; if they renamed, give the username they use NOW. If it is run together like everyonelovesamara, search it as separate words too (everyone loves amara): that is usually what finds them. Reply with ONLY a JSON array of up to 5 candidate usernames (no @), best first.' },
          { role: 'user', content: `Who is on TikTok as "${String(name).slice(0, 80)}", now or formerly?` },
        ],
      }),
    }).then((x) => x.json());

    if (r.error) {
      console.error('[tiktok] deep search:', String(r.error.message || '').slice(0, 120));
      const spent = deepBudget();
      db.setting(DEEP_BUDGET_KEY, { day: spent.day, used: Math.max(0, spent.used - 1) }); // it never ran
      return [];
    }
    const msg = ((r.choices || [])[0] || {}).message || {};
    const out = [];
    const add = (h) => { const v = String(h || '').toLowerCase(); if (/^[\w.]{2,24}$/.test(v) && !out.includes(v)) out.push(v); };

    // What it decided, if it managed to decide before running out of room.
    const arr = (msg.content || '').match(/\[[\s\S]*?\]/);
    if (arr) { try { JSON.parse(arr[0]).forEach(add); } catch {} }

    // What it actually read. A long search often finds the person and then
    // runs out of tokens before saying so, and the handle is sitting right
    // there in the pages it fetched — @notamaraa turned up this way.
    const pages = (msg.executed_tools || []).map((t) => String(t.output || '')).join(' ');
    const counted = new Map();
    for (const m of pages.matchAll(/tiktok\.com\/@([A-Za-z0-9._]{2,24})/g)) {
      const h = m[1].toLowerCase();
      counted.set(h, (counted.get(h) || 0) + 1);
    }
    [...counted.entries()].sort((a, b) => b[1] - a[1]).forEach(([h]) => add(h));

    const picked = out.slice(0, 8);
    if (picked.length) db.setting(DEEP_KEY, { ...seen, [key]: picked });
    return picked;
  } catch (e) {
    console.error('[tiktok] deep search:', e.message);
    return [];
  }
}

// The handles a web search already believes answer this name, in its order —
// its first result is nearly always the person meant. Empty when search is off.
//
// The search engine may be set up to cover the whole web or only tiktok.com, so
// ask the narrow way first and widen if that comes back empty. The second ask
// only happens when the first found nothing, so it rarely costs a search.
async function searchHandles(name) {
  for (const query of [`${name} site:tiktok.com`, `${name} tiktok`]) {
    const out = [];
    for (const hit of await search.webSearch(query)) {
      const m = String(hit.link).match(/tiktok\.com\/@([A-Za-z0-9._]{1,24})/i);
      const handle = m && m[1].toLowerCase().replace(/\.$/, '');
      if (handle && !out.includes(handle)) out.push(handle);
    }
    if (out.length) return out;
  }
  return [];
}

// 1 = same letters, 0 = nothing in common (edit distance over length).
function similarity(a, b) {
  a = letters(a); b = letters(b);
  if (!a || !b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

// Two steps, so fame can never hand back the wrong person: a profile must carry
// roughly the name that was typed before it is considered at all, and only then
// does the verified badge and the size of the following decide between them.
const MIN_MATCH = 0.5;
// A name search guesses; a guess that lands on a 24-follower account has not
// found the creator, it has found an impostor or a namesake. Below this, say
// nothing rather than something wrong. Looking a handle up directly is exempt:
// that is the user naming an account, not us guessing at one.
const MIN_FAME = 10000;

function rank(p) {
  const fame = Math.log10((Number(p.follower_count) || 0) + 1) / 9; // 1B -> 1
  return p.match * 0.35 + fame * 0.5 + (p.verified ? 0.35 : 0) - (p.isPrivate ? 0.05 : 0);
}

// Verified and a close name: nobody else is going to beat this, so stop looking.
const isTheOne = (p) => p.verified && p.match >= 0.75;
const credible = (p) => p.match >= MIN_MATCH && (p.verified || (Number(p.follower_count) || 0) >= MIN_FAME);

// -> { matches, best, failed }. matches: every real profile found, best first,
// each with .match (0-1, how close the display name is). best: the one to go
// with, or null when nothing carries the name. failed: lookups TikTok refused.
// Look up a list of handles and keep the real ones. Stops early on a certain hit.
async function probeHandles(name, handles) {
  const queue = [...handles];
  const matches = [];
  let failed = 0;
  const worker = async () => {
    while (queue.length) {
      const handle = queue.shift();
      try {
        const r = await lookupProfile(handle);
        if (r.status !== 'notfound') {
          const p = { ...r.profile, isPrivate: r.status === 'private', match: similarity(name, r.profile.nickname) };
          matches.push(p);
          if (isTheOne(p)) { queue.length = 0; return; }
        }
      } catch (e) { failed++; console.error('[tiktok] find:', handle, e.message); }
      await sleep(300);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return { matches, failed };
}

// Search first, because its answer is the person; fall back to guessing
// usernames when search is off, finds nothing, or is out of free searches.
async function findProfiles(name) {
  // Three sources, best first: a web search, then a model that knows creators
  // by name, then blind permutations of the letters. Each one only runs when
  // the one before it came up short, so the usual case stays quick.
  const found = await searchHandles(name);
  let { matches, failed } = await probeHandles(name, found.slice(0, 6));
  let best = matches.find(credible) || null;

  const tried = new Set(found);
  for (const source of [aiHandles, guessHandles, deepHandles]) {
    if (best) break;
    const next = (await source(name)).filter((h) => !tried.has(h));
    next.forEach((h) => tried.add(h));
    if (!next.length) continue;
    const more = await probeHandles(name, next);
    matches = matches.concat(more.matches);
    failed += more.failed;
    matches.sort((a, b) => rank(b) - rank(a));
    best = matches.find(credible) || null;
  }
  matches.sort((a, b) => rank(b) - rank(a));
  best = matches.find(credible) || null;
  return { matches, best, failed };
}

// --- Being told who someone is ----------------------------------------------
// Nobody can look up a small creator who renamed: the web has never heard of
// them, and TikTok hands their old handle to whoever grabs it first. But the
// person asking usually knows. So they can say so once, and the bot keeps it.
const ALIAS_KEY = 'tiktokAlias';

const aliases = () => db.setting(ALIAS_KEY) || {};
const aliasOf = (handle) => aliases()[String(handle || '').toLowerCase().replace(/^@+/, '')] || null;

function setAlias(oldHandle, nowHandle) {
  const from = String(oldHandle || '').toLowerCase().replace(/^@+/, '');
  const to = String(nowHandle || '').toLowerCase().replace(/^@+/, '');
  if (!from || !to || from === to) return false;
  db.setting(ALIAS_KEY, { ...aliases(), [from]: to });
  db.save();
  return true;
}

function dropAlias(oldHandle) {
  const from = String(oldHandle || '').toLowerCase().replace(/^@+/, '');
  const all = aliases();
  if (!all[from]) return false;
  delete all[from];
  db.setting(ALIAS_KEY, all);
  db.save();
  return true;
}

// --- Remembering who we've seen ----------------------------------------------
// TikTok releases an old username the moment someone changes it, and never
// forwards it, so a handle alone is no way to find a person again. What we can
// do is note who we've already looked up, and then recognise them by the
// permanent id no matter what they call themselves now.
const MEMORY_KEY = 'tiktokSeen';
const MEMORY_MAX = 400;

function remember(p) {
  if (!p || !p.id || !p.unique_id) return;
  const seen = db.setting(MEMORY_KEY) || {};
  seen[String(p.unique_id).toLowerCase()] = {
    id: String(p.id), nickname: p.nickname || '', at: Date.now(),
  };
  const keys = Object.keys(seen);
  if (keys.length > MEMORY_MAX) {
    keys.sort((a, b) => (seen[a].at || 0) - (seen[b].at || 0))
      .slice(0, keys.length - MEMORY_MAX).forEach((k) => delete seen[k]);
  }
  db.setting(MEMORY_KEY, seen);
}

const recall = (handle) => (db.setting(MEMORY_KEY) || {})[String(handle || '').toLowerCase()] || null;

// Someone we knew under this handle, who is now gone from it or replaced by a
// stranger: look for them under the name they used, and only accept a profile
// whose permanent id is the one we recorded. So it is really them, or nothing.
// Costs nothing when we never saw the handle, or when it is still theirs.
async function findRenamed(handle, currentId = null) {
  const old = recall(handle);
  if (!old || !old.nickname) return null;
  if (currentId && String(currentId) === old.id) return null; // still the same person
  const { matches } = await findProfiles(old.nickname);
  const them = matches.find((p) => String(p.id) === old.id);
  return them ? { ...them, formerly: String(handle) } : null;
}

module.exports = {
  lookupProfile, findProfiles, guessHandles, aiHandles, deepHandles, searchHandles, similarity, rank, MIN_MATCH,
  remember, recall, findRenamed, aliasOf, setAlias, dropAlias, aliases,
};
