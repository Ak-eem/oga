// Global on/off "modes" (owner only). All OFF by default so they never fight
// ghost mode until you deliberately switch one on. The behaviour for each lives
// in index.js (message pipeline) and bot.js (call / delete events).
const db = require('../../core/db');

function toggle(name, key, label, aliases = [], note = '') {
  return {
    name, aliases, category: 'owner', ownerOnly: true,
    desc: `Toggle ${label}`, usage: `${name} on|off`,
    async run(ctx) {
      const a = (ctx.args[0] || '').toLowerCase();
      if (a === 'on' || a === 'off') {
        db.setting(key, a === 'on'); db.save();
        return ctx.reply(`${label}: *${a.toUpperCase()}*` + (a === 'on' && note ? `\n\n${note}` : ''));
      }
      return ctx.reply(`${label} is *${db.setting(key) ? 'ON' : 'OFF'}*.\nUse ${ctx.prefix}${name} on  /  ${ctx.prefix}${name} off` + (note ? `\n\n${note}` : ''));
    },
  };
}

const GHOST_WARN = '⚠️ _This makes your number look active and works against ghost mode. Turn ghost off if you want it to show._';

module.exports = [
  toggle('autoread', 'autoread', 'Auto-read (blue ticks)', ['autoseen']),
  toggle('autoreact', 'autoreact', 'Auto-react to messages', []),
  toggle('autostatus', 'autostatus', 'Auto-view statuses', ['autoviewstatus']),
  toggle('chatbot', 'chatbot', 'AI auto-reply', ['ai']),
  toggle('anticall', 'anticall', 'Auto-reject calls', []),
  toggle('pmblocker', 'pmblocker', 'Ignore DMs from strangers', ['antipm']),
  toggle('antidelete', 'antidelete', 'Reveal deleted messages', ['antidel']),
  toggle('autolikestatus', 'autolikestatus', 'Auto-like (react to) statuses', ['autolike']),
  toggle('autotyping', 'autotyping', 'Show "typing…" before replies', [], GHOST_WARN),
  toggle('autorecording', 'autorecording', 'Show "recording…" before replies', [], GHOST_WARN),
  toggle('autoonline', 'autoonline', 'Keep the bot showing "online"', ['autopresence'], GHOST_WARN),
  toggle('autobio', 'autobio', 'Auto-update the bio with a live clock', [], GHOST_WARN),
  {
    name: 'afk', category: 'owner', ownerOnly: true,
    desc: 'Away mode — auto-replies people who reach you', usage: 'afk <reason>  |  afk off',
    async run(ctx) {
      const key = `afk:${ctx.bot.id || 'main'}`;
      const a = (ctx.args[0] || '').toLowerCase();
      if (a === 'off' || a === 'clear') {
        if (!process.env.OGA_CHECK) { db.setting(key, null); db.setting('afk', null); }
        return ctx.reply('✅ AFK off — welcome back.');
      }
      const reason = (!ctx.body || a === 'on') ? 'Away right now' : ctx.body;
      if (!process.env.OGA_CHECK) db.setting(key, { reason, at: Date.now() });
      return ctx.reply(`😴 AFK set: _${reason}_\nI'll auto-reply anyone who messages you (until you reply).`);
    },
  },
  {
    name: 'autoafk', aliases: ['idleafk'], category: 'owner', ownerOnly: true,
    desc: 'Automatically turn AFK on when you are inactive', usage: 'autoafk on [10m] [reason]  |  autoafk off',
    async run(ctx) {
      const cur = db.setting('autoafk') || { enabled: true, minutes: 10, reason: 'Away right now' };
      const a = (ctx.args[0] || '').toLowerCase();
      if (a === 'off') {
        if (!process.env.OGA_CHECK) db.setting('autoafk', { ...cur, enabled: false });
        return ctx.reply('⏱️ Auto-AFK: *OFF* (use `.afk` manually when away).');
      }
      if (a === 'on') {
        let minutes = cur.minutes || 10;
        let rest = ctx.args.slice(1);
        const mMatch = rest[0] && rest[0].match(/^(\d+)m?$/i);
        if (mMatch) {
          minutes = Math.min(1440, Math.max(1, parseInt(mMatch[1], 10)));
          rest = rest.slice(1);
        }
        const reason = rest.join(' ').trim() || cur.reason || 'Away right now';
        if (!process.env.OGA_CHECK) db.setting('autoafk', { enabled: true, minutes, reason });
        return ctx.reply(`⏱️ Auto-AFK: *ON*\nTriggers after *${minutes}m* without a reply from you.\nReason: _${reason}_`);
      }
      return ctx.reply(
        `⏱️ Auto-AFK is *${cur.enabled ? 'ON' : 'OFF'}* (${cur.minutes || 10}m idle → _${cur.reason || 'Away right now'}_).\n` +
        `Use ${ctx.prefix}autoafk on [10m] [reason]  /  ${ctx.prefix}autoafk off`
      );
    },
  },
];
