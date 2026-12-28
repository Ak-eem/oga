// Override key: lets someone unlock owner-level access (sudo) on ANY bot
// instance that has OVERRIDE_KEY set in its .env — without that bot's owner
// having to add them by hand first. Off by default: only works on a bot
// whose owner opted in by setting the key.
const config = require('../../../config');
const db = require('../../core/db');
const wa = require('../../core/wautil');

const attempts = new Map(); // senderNum -> { count, resetAt }
const WINDOW_MS = 10 * 60 * 1000;
const MAX_TRIES = 5;

function blocked(num) {
  const now = Date.now();
  const a = attempts.get(num);
  if (!a || now > a.resetAt) { attempts.set(num, { count: 1, resetAt: now + WINDOW_MS }); return false; }
  a.count++;
  return a.count > MAX_TRIES;
}

module.exports = {
  name: 'auth', category: 'owner', hidden: true,
  desc: 'Unlock owner-level access on this bot with its shared override key (only works if the owner set one)',
  usage: 'auth <key>',
  async run(ctx) {
    const key = (config.overrideKey || '').trim();
    if (!key) return; // feature off on this bot — stay silent, don't reveal it exists

    const num = wa.num(ctx.sender);
    if (blocked(num)) return; // too many wrong tries — stay silent for the cooldown window

    const given = (ctx.body || '').trim();
    if (!given) return ctx.reply(`Usage: ${ctx.prefix}auth <key>`);
    if (given !== key) return ctx.reply('❌ Wrong key.');

    const list = db.setting('sudo') || [];
    if (!list.includes(num)) { list.push(num); db.setting('sudo', list); }
    return ctx.reply('🔓 Unlocked — you now have owner-level access on this bot.\n_(The bot owner can remove this with .sudo del @you.)_');
  },
};
