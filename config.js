// Oga bot configuration. Plain values you can safely change.
// Secrets (owner number, Telegram token) live in .env, not here.

// Tiny .env loader (no dependency). Reads KEY=VALUE lines from .env if present.
const fs = require('fs');
const path = require('path');
(function loadEnv() {
  try {
    const p = path.join(__dirname, '.env');
    if (!fs.existsSync(p)) return;
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)\s*$/);
      if (!m || line.trim().startsWith('#')) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (process.env[m[1]] === undefined) process.env[m[1]] = v;
    }
  } catch {}
})();

module.exports = {
  // Shown in the menu and some replies. Rename freely.
  name: 'Oga',
  tagline: 'Oga don land.',

  // Command prefix. "." means commands look like .menu .ping .sticker
  prefix: '.',

  // Owner number from .env (digits only, with country code).
  owner: (process.env.OWNER_NUMBER || '').replace(/\D/g, ''),

  // Stable identity of the real owner (never overwritten at runtime). Digits only, with country code.
  creator: (process.env.CREATOR_NUMBER || '').replace(/\D/g, ''),

  // Optional shared password: whoever messages ".auth <key>" to a bot gets owner-level access on that bot. Empty = disabled.
  overrideKey: (process.env.OVERRIDE_KEY || '').trim(),

  // How long that access lasts, in hours.
  authHours: Number(process.env.AUTH_HOURS) > 0 ? Number(process.env.AUTH_HOURS) : 24,

  // Who the bot answers.
  //  'allowlist' = owner anywhere + only groups switched on with ".bot on" (recommended for a main number)
  //  'open'      = anyone, any chat
  //  'private'   = only the owner
  mode: 'open',

  // Rate limits (anti-ban). Milliseconds.
  send: {
    minGap: 300,         // small serialization pause (baileys-antiban adds the main anti-ban jitter)
    maxGap: 800,         // kept low so replies aren't double-delayed
    userCooldown: 2500,  // one person can't trigger commands faster than this
    groupCooldown: 1200, // per-group floor
    // baileys-antiban's own per-send pacing (core/bot.js ANTIBAN_CONFIG reads
    // these). This is the main reason replies feel slow — it's deliberate,
    // so the account looks human rather than bot-fast. Lowering it raises
    // ban risk; it's here, not hardcoded, so that trade-off is visible and
    // .ping can explain it instead of just looking broken.
    antibanMinDelayMs: 1200,
    antibanMaxDelayMs: 4000,
  },

  // Media limits.
  media: {
    maxBytes: 60 * 1024 * 1024, // ~60 MB cap on downloads/outputs
    tmpDir: require('path').join(__dirname, 'media', 'tmp'),
  },

  // Tool paths found on this machine (override in .env if they move).
  // Baileys needs no browser — only ffmpeg/yt-dlp for media commands.
  bin: {
    ffmpeg: process.env.FFMPEG_PATH || 'C:/ffmpeg/bin/ffmpeg.exe',
    ytdlp: process.env.YTDLP_PATH || 'C:/Python314/Scripts/yt-dlp.exe',
  },

  // yt-dlp YouTube auth (optional). Leave empty for anonymous downloads.
  //  cookiesFromBrowser: 'chrome' or 'edge' — reads cookies from that local browser.
  //  cookiesFile: full path to a cookies.txt file.
  //  playerClient: override the YouTube player client, e.g. 'android_vr'.
  ytdlp: {
    cookiesFromBrowser: process.env.YTDLP_COOKIES_FROM_BROWSER || '',
    cookiesFile: process.env.YTDLP_COOKIES_FILE || '',
    playerClient: process.env.YTDLP_PLAYER_CLIENT || '',
  },

  // Optional AI, for the fun commands (roast/pickup/truth/dare/wyr/riddle) and
  // for naming the TikTok creator someone means. Leave apiKey empty to keep the
  // built-in static lines. Groq-compatible by default, and free: get a key at
  // https://console.groq.com/keys. Groq retires model names every few months,
  // so if the AI goes quiet, check https://console.groq.com/docs/models.
  // Gemini when there is a key for it: free, and it knows more. Groq otherwise.
  // Both speak the OpenAI shape, so nothing else in the bot needs to care.
  ai: process.env.GEMINI_API_KEY ? {
    apiKey: process.env.GEMINI_API_KEY,
    model: process.env.AI_MODEL || 'gemini-flash-lite-latest',
    baseUrl: process.env.AI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai',
    // These models think before answering, and thinking eats the whole reply
    // budget on a one-line question. 'low' is the least these models accept —
    // 'none' is refused outright. The lite model answers in ~5s; the full one
    // took nearly two minutes on the free tier, which no chat command can wait for.
    reasoning: process.env.AI_REASONING || 'low',
  } : {
    apiKey: process.env.GROQ_API_KEY || '',
    model: process.env.AI_MODEL || 'openai/gpt-oss-120b',
    baseUrl: process.env.AI_BASE_URL || 'https://api.groq.com/openai/v1',
  },

  // Searching the web costs money on Gemini (grounding needs billing) but is
  // free on Groq's gpt-oss models, so the last-resort lookup stays on Groq
  // whatever the main model is.
  aiSearch: {
    apiKey: process.env.GROQ_API_KEY || '',
    model: process.env.AI_SEARCH_MODEL || 'openai/gpt-oss-120b',
    baseUrl: process.env.AI_SEARCH_BASE_URL || 'https://api.groq.com/openai/v1',
  },

  // Web search. Google closed the Custom Search JSON API to new customers and
  // switched it off for everyone on 2027-01-01, so a new key can no longer be
  // made to work — see .env.example. Kept because an older key still runs
  // until then, and because search.js degrades quietly when there is none.
  search: {
    apiKey: process.env.GOOGLE_SEARCH_KEY || '',
    cx: process.env.GOOGLE_SEARCH_CX || '',
  },

  // Ghost mode default: no blue ticks, no typing, no "online" presence.
  ghost: true,

  // Local dashboard port (http://localhost:<port>).
  dashboardPort: 4545,
};
