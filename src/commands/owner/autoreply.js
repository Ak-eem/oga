// Keyword auto-replies. When ON, an incoming message containing a trigger word
// gets the matching canned reply (enforced in index.js). Separate from the AI
// chatbot: these are fixed, predictable rules you control.
const db = require('../../core/db');

function rules() { return db.setting('autoreply_rules') || {}; }

module.exports = {
  name: 'autoreply', aliases: ['ar'], category: 'owner', ownerOnly: true,
  desc: 'Canned replies to keywords', usage: 'autoreply on|off | add trigger=reply | del trigger | list',
  async run(ctx) {
    const sub = (ctx.args[0] || '').toLowerCase();

    if (sub === 'on' || sub === 'off') { db.setting('autoreply', sub === 'on'); db.save(); return ctx.reply(`Auto-reply is *${sub.toUpperCase()}*.`); }

    if (sub === 'add') {
      const rest = ctx.body.replace(/^add\s*/i, '');
      const i = rest.indexOf('=');
      if (i < 1) return ctx.reply(`${ctx.prefix}autoreply add price = Our price list is …`);
      const trigger = rest.slice(0, i).trim().toLowerCase();
      const reply = rest.slice(i + 1).trim();
      if (!trigger || !reply) return ctx.reply('Give both a trigger and a reply: ' + ctx.prefix + 'autoreply add hello = Hi there!');
      const r = rules(); r[trigger] = reply; db.setting('autoreply_rules', r); db.save();
      return ctx.reply(`✅ When someone says "*${trigger}*" I'll reply:\n${reply}\n\n_(Auto-reply is currently ${db.setting('autoreply') ? 'ON' : 'OFF'} — turn it on with ${ctx.prefix}autoreply on)_`);
    }

    if (sub === 'del' || sub === 'remove') {
      const trigger = ctx.args.slice(1).join(' ').trim().toLowerCase();
      const r = rules();
      if (!r[trigger]) return ctx.reply('No rule for that trigger.');
      delete r[trigger]; db.setting('autoreply_rules', r); db.save();
      return ctx.reply(`🗑️ Removed "*${trigger}*".`);
    }

    const r = rules();
    const keys = Object.keys(r);
    return ctx.reply(
      `💬 *Auto-reply* is *${db.setting('autoreply') ? 'ON' : 'OFF'}*\n\n` +
      (keys.length ? keys.map((k) => `• *${k}* → ${r[k].slice(0, 40)}`).join('\n') : '_(no rules yet)_') +
      `\n\n${ctx.prefix}autoreply add trigger = reply\n${ctx.prefix}autoreply del trigger\n${ctx.prefix}autoreply on | off`);
  },
};
