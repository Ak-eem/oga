// Oga bot entry point. Loads commands, starts WhatsApp account(s) on Baileys,
// routes messages, feeds the chat store, serves the dashboard/replica UI and
// runs background jobs.
const fs = require('fs');
const path = require('path');
const config = require('../config');
const db = require('./core/db');
const media = require('./core/media');
const wa = require('./core/wautil');
const store = require('./core/store');
const ai = require('./core/ai');
const access = require('./core/access');
const ownerGuard = require('./core/ownerGuard');
const { loadCommands } = require('./core/loader');
const { handle, parse } = require('./core/router');
const { Bot, AUTH_ROOT } = require('./core/bot');

// Quieten known-benign Signal decryption noise (duplicate / out-of-order
// messages — very common right after a restart or a fresh link). We don't hide
// it: it's compacted into a throttled one-liner so real errors still stand out.
(() => {
  const NOISE = /Failed to decrypt message with any known session|MessageCounterError|Key used already or never filled|Session error:/i;
  let count = 0, last = 0;
  const origErr = console.error.bind(console);
  const flush = () => { if (count) { origErr(`[baileys] ${count} undecryptable message(s) skipped (non-fatal — normal after linking / duplicate delivery)`); count = 0; } };
  const wrap = (orig) => (...args) => {
    const s = args.map((a) => (a && a.stack) ? a.stack : String(a)).join(' ');
    if (NOISE.test(s)) { count++; const now = Date.now(); if (now - last > 20000) { last = now; flush(); } return; }
    orig(...args);
  };
  console.error = wrap(origErr);
  console.log = wrap(console.log.bind(console));
  setInterval(flush, 30000).unref();
})();

if (!config.owner) {
  console.error('\n[oga] OWNER_NUMBER is not set. Copy .env.example to .env and fill it in.\n');
  process.exit(1);
}

const registry = loadCommands();
console.log(`[oga] loaded ${registry.commands.size} commands in ${Object.keys(registry.byCategory).length} categories`);
if (registry.errors.length) console.warn('[oga] command errors:\n  ' + registry.errors.join('\n  '));

// Manager: holds every running account. The dashboard/replica talks to this.
const manager = {
  registry,
  store,
  accounts: new Map(), // id -> Bot
  active: 'main',
  pairCodes: new Map(), // id -> last pairing code (for the dashboard)

  get(id) { return this.accounts.get(id || this.active); },
  list() { return [...this.accounts.values()]; },
  chats(id) { return store.chats(id || this.active); },
  messages(id, jid) { return store.messages(id || this.active, jid); },

  add(id, pairNumber = null) {
    if (this.accounts.has(id)) return this.accounts.get(id);
    const bot = new Bot({
      id, registry, pairNumber,
      onReady: (b) => { greet(b); this.pairCodes.delete(id); },
      onPair: (bid, code) => this.pairCodes.set(bid, code),
      onMessage: (b, m, type) => onMessage(b, m, type),
      onHistory: (b, h) => store.ingestHistory(b.id, h),
      onContacts: (b, cs) => store.ingestContacts(b.id, cs),
      onPhoneShare: (b, d) => { try { store.rememberPn(b.id, d.lid, d.jid); } catch {} },
      onGroupParticipants: (b, u) => onGroupUpdate(b, u).catch(() => {}),
    });
    this.accounts.set(id, bot);
    return bot;
  },
};

// Which account ids are linked? A folder without a login doesn't count: starting
// it only waits on a QR nobody scans, and loops on "connection closed (code 408)".
function linkedAccountIds() {
  if (!fs.existsSync(AUTH_ROOT)) return [];
  return fs.readdirSync(AUTH_ROOT).filter((n) => {
    try { return !!JSON.parse(fs.readFileSync(path.join(AUTH_ROOT, n, 'creds.json'), 'utf8')).me; } catch { return false; }
  });
}

// One-time "connected" greeting to the account's own chat.
const greeted = new Set();
function greet(bot) {
  if (!bot.me || greeted.has(bot.id)) return;
  greeted.add(bot.id);
  const text = `✅ *Oga* don land.\nConnected on this device (${wa.num(bot.me)}).\nSend ${db.setting('prefix') || config.prefix}menu to see what I can do.`;
  // Send straight through the socket (not the anti-ban queue) so a flaky
  // self-send right after linking doesn't surface as a "[queue] send failed".
  const tryGreet = async (attempt) => {
    try { await bot.sock.sendMessage(bot.me, { text }); }
    catch (e) {
      if (attempt < 2) return setTimeout(() => tryGreet(attempt + 1), 7000);
      console.log(`[${bot.id}] startup self-ping skipped (${e.message}) — bot is connected and fine`);
    }
  };
  setTimeout(() => tryGreet(1), 6000);
}

const LINK_RE = /(chat\.whatsapp\.com\/|https?:\/\/)/i;
const AUTO_EMOJIS = [
  // Smileys & faces
  '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃', '😉', '😊', '😇',
  '🥰', '😍', '🤩', '😘', '😗', '😚', '😋', '😛', '😜', '🤪', '😝', '🤑', '🤗',
  '🤭', '🤫', '🤔', '🤐', '🤨', '😐', '😑', '😶', '😏', '😒', '🙄', '😬', '😌',
  '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕', '🤢', '🤮', '🤧', '🥵', '🥶', '🥴',
  '😵', '🤯', '🤠', '🥳', '😎', '🤓', '🧐', '😕', '😟', '🙁', '😮', '😯', '😲',
  '😳', '🥺', '😦', '😧', '😨', '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞',
  '😓', '😩', '😫', '🥱', '😤', '😡', '😠', '🤬', '😈', '👿', '💀', '💩', '🤡',
  '👻', '👽', '👾', '🤖',
  // Hearts & love
  '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞',
  '💓', '💗', '💖', '💘', '💝', '💋', '💌',
  // Gestures & hands
  '👍', '👎', '👌', '🤏', '✌️', '🤞', '🤟', '🤘', '🤙', '👈', '👉', '👆', '👇',
  '☝️', '👋', '🤚', '🖐️', '✋', '🖖', '👏', '🙌', '👐', '🤲', '🤝', '🙏', '💪',
  // Nature, animals & food
  '🔥', '✨', '⭐', '🌟', '💫', '⚡', '💥', '💢', '💦', '💨', '🌈', '☀️', '🌙',
  '🌸', '🌹', '🌻', '🍀', '🌿', '🐶', '🐱', '🦁', '🐸', '🦋', '🐝', '🦅', '🐍',
  '🍕', '🍔', '🍟', '🍿', '🍩', '🍪', '🎂', '☕', '🍵', '🍻', '🥂', '🍾',
  // Activities, objects & symbols
  '🎉', '🎊', '🎈', '🎁', '🏆', '🥇', '🎯', '🎮', '🎲', '🎵', '🎶', '🎤', '🎧',
  '🚀', '💎', '👑', '💡', '🔔', '📌', '💯', '✅', '❌', '❗', '❓', '‼️', '♾️',
];
const DEFAULT_BADWORDS = ['fuck', 'shit', 'bitch', 'asshole', 'bastard', 'motherfucker', 'cunt', 'nigger', 'faggot', 'dickhead'];
const _afkPinged = new Map(); // sender -> ts (don't spam the AFK auto-reply)
const _spam = new Map();      // chatId:sender -> [recent timestamps]

function spamHit(chatId, senderNum) {
  const key = chatId + ':' + senderNum;
  const now = Date.now();
  const arr = (_spam.get(key) || []).filter((t) => now - t < 7000);
  arr.push(now); _spam.set(key, arr);
  return arr.length > 5; // more than 5 messages in 7s
}

async function groupAdmins(bot, chatId) {
  try {
    const meta = await bot.sock.groupMetadata(chatId);
    return new Set((meta.participants || []).filter((p) => p.admin === 'admin' || p.admin === 'superadmin').map((p) => wa.num(p.id)));
  } catch { return new Set(); }
}

async function autoStickerify(bot, m, chatId) {
  const sharp = require('sharp');
  const buf = await wa.downloadBuffer(bot.sock, { key: m.key, message: wa.unwrap(m.message) });
  if (!buf) return;
  const webp = await sharp(buf).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp().toBuffer();
  await bot.sendMedia(chatId, { buffer: webp, mimetype: 'image/webp' }, { sendMediaAsSticker: true });
}

// Returns true if the message was deleted/handled (skip command routing).
async function moderateGroup(bot, m, chatId, senderNum, g) {
  if (senderNum === config.owner) return false;
  const msg = wa.unwrap(m.message) || {};
  const text = wa.textOf(m.message) || '';

  if (g.autosticker && msg.imageMessage) { try { await autoStickerify(bot, m, chatId); } catch {} }

  const wantsMod = g.antilink || g.antibadword || g.antisticker || g.antitag || g.antispam || g.antibot;
  if (!wantsMod) return false;
  const admins = await groupAdmins(bot, chatId);
  if (admins.has(senderNum)) return false; // admins are exempt from deletions

  const del = async (note) => {
    try { await bot.sock.sendMessage(chatId, { delete: m.key }); } catch {}
    if (note) bot.sendText(chatId, note);
  };

  // Antibot: delete messages that look like commands aimed at ANOTHER bot —
  // a known bot-prefix char immediately followed by a letter/digit. Our own
  // prefix is excluded, so Oga's own commands are never caught. Deletes (does
  // not kick) to avoid throwing real people out on a false positive.
  if (g.antibot) {
    const prefix = db.setting('prefix') || config.prefix;
    const others = ['/', '!', '#', '\\', '$', '&', '?', '.', '~'].filter((p) => p !== prefix);
    const re = new RegExp('^[' + others.map((c) => '\\' + c).join('') + '][A-Za-z0-9]');
    if (re.test(text.trim())) { await del(`🤖 @${senderNum} other bots no dey allowed here.`); return true; }
  }

  if (g.antilink && LINK_RE.test(text)) { await del(`🔗 @${senderNum} links no dey allowed here.`); return true; }
  if (g.antisticker && msg.stickerMessage) { await del(); return true; }
  if (g.antibadword) {
    const words = (g.badwords && g.badwords.length) ? g.badwords : DEFAULT_BADWORDS;
    const low = text.toLowerCase();
    if (words.some((w) => low.includes(w))) { await del(`🚫 @${senderNum} mind your language.`); return true; }
  }
  if (g.antitag && (wa.mentionsOf(m.message) || []).length >= 5) { await del(`📢 @${senderNum} no mass-tagging.`); return true; }
  if (g.antispam && spamHit(chatId, senderNum)) { await del(); return true; }
  return false;
}

// read/react/afk — all opt-in, all best-effort.
async function autoFeatures(bot, m, chatId, isGroup, fromMe, senderNum) {
  if (fromMe) {
    const isBotEcho = !!(m.key && m.key.id && bot._botMsgIds && bot._botMsgIds.has(m.key.id));
    if (!isBotEcho) {
      const parsed = parse(wa.textOf(m.message));
      if (!parsed) {
        if (typeof bot.markOwnerActive === 'function') bot.markOwnerActive();
      } else if (parsed.command !== 'afk' && parsed.command !== 'autoafk') {
        bot._lastOwnerActive = Date.now();
      }
    }
    return;
  }
  if (db.setting('autoread')) { try { await bot.sock.readMessages([m.key]); } catch {} }
  if (db.setting('autoreact')) {
    try { await bot.sock.sendMessage(chatId, { react: { text: AUTO_EMOJIS[Math.floor(Math.random() * AUTO_EMOJIS.length)], key: m.key } }); } catch {}
  }
  const afk = db.setting(`afk:${bot.id}`) || db.setting('afk');
  if (afk) {
    const myNums = new Set([wa.num(bot.me || ''), config.owner].filter(Boolean));
    const myLid = bot.sock && bot.sock.user && bot.sock.user.lid ? wa.num(bot.sock.user.lid) : null;
    if (myLid) myNums.add(myLid);
    const mentionsOwner = (wa.mentionsOf(m.message) || []).some((j) => myNums.has(wa.num(j)));
    if (!isGroup || mentionsOwner) {
      const pKey = `${bot.id}:${senderNum}`;
      const prev = _afkPinged.get(pKey);
      // Reset per-sender cooldown whenever a new AFK session starts (afk.at changes).
      if (!prev || prev.at !== afk.at || Date.now() - prev.ts > 10 * 60 * 1000) {
        _afkPinged.set(pKey, { at: afk.at, ts: Date.now() });
        bot.sendText(chatId, `😴 _AFK:_ ${afk.reason}\n_(auto-reply — I'll get back to you.)_`);
      }
    }
  }
}

// Antidelete: WhatsApp sends deletions as a protocol REVOKE. Re-send the stored
// original to the owner's own chat.
async function handleAntidelete(bot, chatId, delKey) {
  if (!delKey || !delKey.id) return;
  const rec = (store.messages(bot.id, chatId) || []).find((x) => x.id === delKey.id);
  if (!rec || rec.fromMe) return;
  const who = rec.author ? '@' + wa.num(rec.author) : wa.num(chatId);
  let head = `🗑️ *Deleted message* from ${who}`;
  if (chatId.endsWith('@g.us')) head += ` in a group`;
  if (rec.text) bot.sendText(bot.me, `${head}:\n${rec.text}`);
  else bot.sendText(bot.me, `${head} (a ${rec.kind}).`);
  if (rec.media) {
    try {
      const abs = store.mediaPath(rec.media);
      const buf = fs.readFileSync(abs);
      await bot.sendMedia(bot.me, { buffer: buf, mimetype: rec.mimetype || 'image/jpeg' }, {});
    } catch {}
  }
}

async function onMessage(bot, m, type) {
  try { await store.ingestLive(bot.id, bot, m); } catch (e) { console.error('[store]', e.message); }
  if (type !== 'notify') return;

  const chatId = m.key.remoteJid;
  if (!chatId) return;
  const isGroup = chatId.endsWith('@g.us');
  const fromMe = !!m.key.fromMe;
  const sender = fromMe ? bot.me : (isGroup ? (m.key.participant || m.participant) : chatId);
  const senderNum = wa.num(sender || '');

  // Status updates: auto-view if enabled, then stop.
  if (chatId === 'status@broadcast') {
    if (!fromMe && db.setting('autostatus')) { try { await bot.sock.readMessages([m.key]); } catch {} }
    if (!fromMe && db.setting('autolikestatus')) {
      try { await bot.sock.sendMessage('status@broadcast', { react: { text: '❤️', key: m.key } }, { statusJidList: [m.key.participant || m.key.remoteJid] }); } catch {}
    }
    return;
  }

  // Antidelete: a deletion arrives as a protocol REVOKE.
  const proto = (wa.unwrap(m.message) || {}).protocolMessage;
  if (proto && (proto.type === 0 || proto.type === 'REVOKE')) {
    if (db.setting('antidelete')) { try { await handleAntidelete(bot, chatId, proto.key); } catch {} }
    return;
  }

  try { if (sender && sender.endsWith('@s.whatsapp.net') && !fromMe) db.user(sender).xp += 1; } catch {}

  try { await autoFeatures(bot, m, chatId, isGroup, fromMe, senderNum); } catch {}

  // PM blocker: ignore DMs from strangers (non-owner/sudo) when on. ".auth" still
  // gets through, since a DM is the only place it works.
  if (!isGroup && !fromMe && db.setting('pmblocker') && !access.isOwner(senderNum)) {
    const parsed = parse(wa.textOf(m.message));
    if (!parsed || parsed.command !== 'auth') return;
  }

  // Group moderation.
  if (isGroup && !fromMe) {
    const g = db.group(chatId);
    if (g.enabled) { try { if (await moderateGroup(bot, m, chatId, senderNum, g)) return; } catch {} }
  }

  // Chatbot: AI auto-reply to non-command DMs when on.
  if (!fromMe && !isGroup && db.setting('chatbot')) {
    const body = wa.textOf(m.message) || '';
    const prefix = db.setting('prefix') || config.prefix;
    if (body && !body.startsWith(prefix)) {
      try {
        const reply = await ai.gen('You are Oga, a friendly, concise WhatsApp assistant. Reply helpfully in 1-3 sentences.', body, { maxTokens: 160 });
        if (reply) { bot.sendText(chatId, reply); return; }
      } catch {}
    }
  }

  // Keyword auto-replies (fixed, owner-defined). Non-command messages only.
  if (!fromMe && db.setting('autoreply')) {
    const body = (wa.textOf(m.message) || '').toLowerCase();
    const prefix = db.setting('prefix') || config.prefix;
    if (body && !body.startsWith(prefix)) {
      const rost = db.setting('autoreply_rules') || {};
      for (const trig of Object.keys(rost)) {
        if (body.includes(trig)) { bot.sendText(chatId, rost[trig], m); return; }
      }
    }
  }

  return handle(bot, m);
}

async function onGroupUpdate(bot, u) {
  // Antihijack: revert an unauthorized admin demotion and alert the owner.
  try {
    const gg = db.group(u.id);
    if (gg.antihijack && u.action === 'demote') {
      const actor = u.author ? wa.num(u.author) : null;
      const meNum = wa.num(bot.me || '');
      if (actor && actor !== config.owner && actor !== meNum) {
        try { await bot.sock.groupParticipantsUpdate(u.id, u.participants, 'promote'); } catch {}
        bot.sendText(u.id, `🛡️ Antihijack: reverted an admin change by @${actor}.`);
      }
    }
  } catch {}
  const g = db.group(u.id);
  if (!g.enabled) return;
  if (u.action === 'add' && g.welcome) {
    for (const jid of u.participants) bot.sendText(u.id, g.welcome.replace('@user', `@${wa.num(jid)}`));
  } else if (u.action === 'remove' && g.goodbye) {
    for (const jid of u.participants) bot.sendText(u.id, g.goodbye.replace('@user', `@${wa.num(jid)}`));
  }
}

// Start every linked account. With none yet, start "main" so it can be linked.
const ids = linkedAccountIds();
if (!ids.length) ids.push('main');
if (!ids.includes(manager.active)) manager.active = ids[0];
for (const id of ids) manager.add(id);
Promise.all(manager.list().map((b) => b.start())).catch((e) => console.error('[oga] start error', e));

// Safety net: re-check every 10 min in case the owner ends up blocked.
ownerGuard.startWatch(() => manager.list());

// Web dashboard + replica UI.
try {
  const { startDashboard } = require('./dashboard/server');
  startDashboard(manager, config.dashboardPort || 4545);
} catch (e) {
  console.error('[oga] dashboard failed to start:', e.message);
}

// Optional Telegram bridge (link a WhatsApp from Telegram). Off unless
// TELEGRAM_BOT_TOKEN is set in .env.
try {
  require('./telegram').startTelegram(manager);
} catch (e) {
  console.error('[oga] telegram bridge failed to start:', e.message);
}

// Background jobs.
setInterval(() => media.sweep(), 15 * 60 * 1000);
setInterval(() => dueReminders(), 30 * 1000);
setInterval(() => checkIdleAfk(), 30 * 1000);

function checkIdleAfk() {
  const cfg = db.setting('autoafk') ?? { enabled: true, minutes: 10, reason: 'Away right now' };
  if (!cfg || !cfg.enabled) return;
  const idleMs = Math.max(1, cfg.minutes || 10) * 60 * 1000;
  const now = Date.now();
  for (const b of manager.list()) {
    if (!b.ready) continue;
    if (db.setting(`afk:${b.id}`) || db.setting('afk')) continue;
    if (now - (b._lastOwnerActive || now) >= idleMs) {
      db.setting(`afk:${b.id}`, { reason: cfg.reason || 'Away right now', at: now, auto: true });
    }
  }
}

// Keep-online (opt-in; fights ghost mode).
setInterval(() => {
  if (!db.setting('autoonline')) return;
  for (const b of manager.list()) { if (b.ready) { try { b.sock.sendPresenceUpdate('available'); } catch {} } }
}, 60 * 1000);

// Auto-bio: refresh the About line with a live clock (opt-in).
setInterval(() => {
  if (!db.setting('autobio')) return;
  const b = manager.get('main');
  if (!b || !b.ready || typeof b.sock.updateProfileStatus !== 'function') return;
  const now = new Date().toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' });
  try { b.sock.updateProfileStatus(`🤖 Oga online · ${now}`); } catch {}
}, 10 * 60 * 1000);

function dueReminders() {
  const now = Date.now();
  const due = db.data.reminders.filter((r) => r.at <= now);
  if (!due.length) return;
  db.data.reminders = db.data.reminders.filter((r) => r.at > now);
  db.save();
  const bot = manager.get('main');
  if (!bot || !bot.ready) { db.data.reminders.push(...due); db.save(); return; }
  for (const r of due) bot.sendText(r.chat, `⏰ Reminder: ${r.text}`);
}

process.on('unhandledRejection', (e) => {
  const msg = (e && e.message) || String(e);
  // Baileys fires background retry-receipt / Signal-session ops that can reject
  // with bad-request for un-decryptable (often @lid) messages. Non-fatal noise.
  if (/bad-request|no-session|SessionError|No session|Bad MAC/i.test(msg)) {
    return console.warn('[baileys] background op failed (non-fatal):', msg);
  }
  console.error('[unhandledRejection]', e && e.stack ? e.stack : e);
});
process.on('uncaughtException', (e) => console.error('[uncaughtException]', e && e.stack ? e.stack : e));

module.exports = { manager };
