// One-shot helper used by .github/workflows/owner-guard.yml to apply the
// owner anti-block guard on the fix/owner-guard branch. Deleted after merge.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const write = (p, s) => {
  const full = path.join(ROOT, p);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, s);
};

function patch(file, edits) {
  let s = read(file);
  for (const [from, to] of edits) {
    if (s.includes(to)) continue;
    s = s.replace(from, to);
    if (!s.includes(to)) throw new Error('patch anchor not found in ' + file + ': ' + from.slice(0, 80));
  }
  write(file, s);
}

// 1) New safety-net module.
const OWNER_GUARD = String.raw`// Never let the bot keep the owner blocked on WhatsApp.
//
//   numberOf(jid)       — digits from a WhatsApp jid, or ''.
//   isOwnerNumber(num)  — true for config.owner, config.creator and every
//                         .sudo user (the same set access.isPermanentOwner uses).
//   guardBot(bot)       — if the bot's own blocklist contains an owner number,
//                         unblock it. Safe to call any time: silent when the
//                         socket isn't connected yet, one console.error on failure.
//   startWatch(getBots) — runs the check now, then again every 10 minutes.
const config = require('../../config');
const access = require('./access');

const CHECK_MS = 10 * 60 * 1000;

// WhatsApp jids: 2348012345678@s.whatsapp.net, 2348012345678:12@s.whatsapp.net,
// 2348012345678@c.us, or the newer hidden 123...@lid. Returns digits, or ''.
function numberOf(jid) {
  if (jid === null || jid === undefined) return '';
  return String(jid).split('@')[0].split(':')[0].replace(/\D/g, '');
}

function isOwnerNumber(num) {
  const n = num === null || num === undefined ? '' : String(num).replace(/\D/g, '');
  if (!n) return false;
  try { if (access.isPermanentOwner(n)) return true; } catch { /* read config directly below */ }
  try {
    if (n === config.owner || n === config.creator) return true;
    const sudo = require('./db').setting('sudo');
    return Array.isArray(sudo) && sudo.map(numberOf).includes(n);
  } catch { return false; }
}

async function guardBot(bot) {
  try {
    const sock = bot && bot.sock;
    if (!sock || !bot.ready || typeof sock.fetchBlocklist !== 'function') return; // not connected yet
    const list = await sock.fetchBlocklist();
    if (!Array.isArray(list) || !list.length) return;
    for (const jid of list) {
      const num = numberOf(jid);
      if (!isOwnerNumber(num)) continue;
      try {
        await sock.updateBlockStatus(jid, 'unblock');
        console.log('[' + (bot.id || 'bot') + '] unblocked the owner (' + num + ') — it was on the blocklist');
      } catch (e) {
        console.error('[' + (bot.id || 'bot') + '] owner is on the blocklist (' + num + ') and could not be unblocked:',
          (e && e.message) || e);
      }
    }
  } catch (e) {
    console.error('[' + ((bot && bot.id) || 'bot') + '] owner blocklist check failed:', (e && e.message) || e);
  }
}

function startWatch(getBots) {
  const run = () => {
    try {
      const bots = typeof getBots === 'function' ? getBots() : getBots;
      for (const bot of Array.isArray(bots) ? bots : []) guardBot(bot);
    } catch (e) {
      console.error('[ownerGuard] check failed:', (e && e.message) || e);
    }
  };
  run();
  try { return setInterval(run, CHECK_MS); } catch { return null; }
}

module.exports = { numberOf, isOwnerNumber, guardBot, startWatch, CHECK_MS };
`;
write('src/core/ownerGuard.js', OWNER_GUARD);

// 2) Guard the WhatsApp block command.
patch('src/commands/owner/owner2.js', [
  [
    "const access = require('../../core/access');",
    "const access = require('../../core/access');\nconst ownerGuard = require('../../core/ownerGuard');",
  ],
  [
    "      if (!jid) return ctx.reply('Tag someone, reply to their message, or run this inside their chat.');\n      try { await ctx.sock.updateBlockStatus(jid, 'block');",
    "      if (!jid) return ctx.reply('Tag someone, reply to their message, or run this inside their chat.');\n      if (ownerGuard.isOwnerNumber(ownerGuard.numberOf(jid))) return ctx.reply(\"I can't block you.\");\n      try { await ctx.sock.updateBlockStatus(jid, 'block');",
  ],
]);

// 3) Guard `ban` (targets the same person in the bot's own ban list).
patch('src/commands/owner/owner.js', [
  [
    "const db = require('../../core/db');",
    "const db = require('../../core/db');\nconst ownerGuard = require('../../core/ownerGuard');",
  ],
  [
    "      if (!target) return ctx.reply('Reply to someone or tag them: ' + ctx.prefix + 'ban @user');\n      db.user(target).banned = true; db.save();",
    "      if (!target) return ctx.reply('Reply to someone or tag them: ' + ctx.prefix + 'ban @user');\n      if (ownerGuard.isOwnerNumber(ownerGuard.numberOf(target))) return ctx.reply(\"I can't block you.\");\n      db.user(target).banned = true; db.save();",
  ],
]);

console.log('owner guard applied: src/core/ownerGuard.js, src/commands/owner/owner2.js, src/commands/owner/owner.js');
