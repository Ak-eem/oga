// Override key: lets someone unlock owner-level access on ANY bot instance that
// has OVERRIDE_KEY set in its .env — without that bot's owner having to add them
// by hand first. Off by default. Access is temporary (AUTH_HOURS), the key is
// only accepted in a DM, and the owner is told every time it is used.
const crypto = require('crypto');
const config = require('../../../config');
const access = require('../../core/access');
const store = require('../../core/store');
const wa = require('../../core/wautil');

const failures = new Map(); // senderNum -> { count, resetAt }
const WINDOW_MS = 10 * 60 * 1000;
const MAX_TRIES = 5;

function lockedOut(num) {
  const f = failures.get(num);
  if (f && Date.now() > f.resetAt) { failures.delete(num); return false; }
  return !!f && f.count >= MAX_TRIES;
}
function recordFailure(num) {
  const f = failures.get(num) || { count: 0, resetAt: Date.now() + WINDOW_MS };
  f.count++;
  failures.set(num, f);
}

// Hash first so the comparison takes the same time whatever was typed.
const digest = (s) => crypto.createHash('sha256').update(s).digest();
const sameKey = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

module.exports = {
  name: 'auth', category: 'owner', hidden: true,
  desc: 'Unlock temporary owner-level access with the shared override key (DM only; only works if the owner set one)',
  usage: 'auth <key>',
  async run(ctx) {
    const key = (config.overrideKey || '').trim();
    if (!key) return; // feature off on this bot — stay silent, don't reveal it exists

    const num = wa.num(ctx.sender);
    if (lockedOut(num)) return; // too many wrong tries — stay silent for the window

    const given = (ctx.body || '').trim();
    const correct = !!given && sameKey(given, key);
    if (given && !correct) recordFailure(num);

    const mk = (ctx.m && ctx.m.key) || {};
    const tellOwner = async (text) => { try { await ctx.bot.sendText(ctx.bot.me, text); } catch {} };

    if (ctx.isGroup) {
      if (correct) {
        // Everyone in the group has now seen it. Works only if the bot is admin.
        try { await ctx.sock.sendMessage(ctx.chatId, { delete: mk }); } catch {}
        await tellOwner(`⚠️ @${num} typed your real override key in a group. No access was given, but people there may have seen it. Change OVERRIDE_KEY in .env and restart.`);
      }
      return ctx.reply(`🔒 ${ctx.prefix}auth only works in a private chat with the bot.`);
    }

    if (!given) return ctx.reply(`Usage: ${ctx.prefix}auth <key>`);
    if (!correct) return ctx.reply('❌ Wrong key.');

    failures.delete(num);
    if (access.isPermanentOwner(num, !!mk.fromMe)) return ctx.reply('You already have owner access here.');

    const pn = store.pnFor(ctx.bot.id, ctx.sender);
    access.grant([num, pn, wa.num(mk.remoteJidAlt)], config.authHours * 60 * 60 * 1000);

    await tellOwner(`🔓 @${pn || num} just unlocked owner access with the override key. It ends in ${config.authHours}h.\nTo end it now: ${ctx.prefix}sudo del ${pn || num}`);
    return ctx.reply(`🔓 Unlocked — you have owner-level access on this bot for ${config.authHours}h.`);
  },
};
