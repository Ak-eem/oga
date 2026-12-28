// Group moderation: per-group toggles (enforced in index.js), plus delete and
// join-request tools. Toggles default OFF.
const db = require('../../core/db');
const wa = require('../../core/wautil');

function gtoggle(name, key, label, aliases = []) {
  return {
    name, aliases, category: 'group', groupOnly: true, adminOnly: true,
    desc: `Toggle ${label}`, usage: `${name} on|off`,
    async run(ctx) {
      const g = db.group(ctx.chatId);
      const a = (ctx.args[0] || '').toLowerCase();
      if (a === 'on' || a === 'off') { g[key] = a === 'on'; db.save(); return ctx.reply(`${label}: *${a.toUpperCase()}*`); }
      return ctx.reply(`${label} is *${g[key] ? 'ON' : 'OFF'}*.\nUse ${ctx.prefix}${name} on / off`);
    },
  };
}

module.exports = [
  gtoggle('antibot', 'antibot', "Delete other bots' command messages", []),
  gtoggle('antihijack', 'antihijack', 'Revert unauthorized admin demotions', ['antitakeover']),
  {
    name: 'protect', category: 'group', groupOnly: true, adminOnly: true,
    desc: 'One switch for antilink + antibot + antihijack', usage: 'protect on|off',
    async run(ctx) {
      const g = db.group(ctx.chatId);
      const a = (ctx.args[0] || '').toLowerCase();
      if (a === 'on' || a === 'off') {
        const on = a === 'on';
        g.antilink = on; g.antibot = on; g.antihijack = on; db.save();
        return ctx.reply(`🛡️ Protection *${a.toUpperCase()}* (antilink + antibot + antihijack).`);
      }
      return ctx.reply(`🛡️ Protection is *${(g.antilink && g.antibot && g.antihijack) ? 'ON' : 'partial/off'}*.\nUse ${ctx.prefix}protect on / off\n_(Bundles antilink + antibot + antihijack. The bot must be a group admin.)_`);
    },
  },
  gtoggle('antibadword', 'antibadword', 'Delete bad-word messages', ['antiswear']),
  gtoggle('antisticker', 'antisticker', 'Delete stickers', []),
  gtoggle('antitag', 'antitag', 'Delete mass-mention messages', ['antimention']),
  gtoggle('antispam', 'antispam', 'Delete rapid-fire spam', []),
  gtoggle('autosticker', 'autosticker', 'Auto-convert images to stickers', []),
  {
    name: 'badwords', category: 'group', groupOnly: true, adminOnly: true,
    desc: 'Set the bad-word list for this group', usage: 'badwords word1, word2, …  (or: badwords list)',
    async run(ctx) {
      const g = db.group(ctx.chatId);
      if (!ctx.body || ctx.body.toLowerCase() === 'list') {
        return ctx.reply(`🚫 Bad words: ${(g.badwords && g.badwords.length) ? g.badwords.join(', ') : '(using default list)'}`);
      }
      g.badwords = ctx.body.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
      db.save();
      return ctx.reply(`✅ Saved ${g.badwords.length} bad words for this group.`);
    },
  },
  {
    name: 'del', aliases: ['delete'], category: 'group', groupOnly: true, adminOnly: true,
    desc: 'Delete the message you replied to', usage: 'del (reply to a message)',
    async run(ctx) {
      const ci = wa.contextInfoOf(ctx.m.message);
      if (!ci || !ci.stanzaId) return ctx.reply('Reply to the message you want to delete with ' + ctx.prefix + 'del');
      const key = { remoteJid: ctx.chatId, fromMe: false, id: ci.stanzaId, participant: ci.participant };
      try { await ctx.sock.sendMessage(ctx.chatId, { delete: key }); } catch (e) { return ctx.reply('Could not delete: ' + e.message); }
    },
  },
  {
    name: 'pending', category: 'group', groupOnly: true, adminOnly: true,
    desc: 'List / approve / reject join requests', usage: 'pending  |  pending approve|reject all',
    async run(ctx) {
      let list;
      try { list = await ctx.sock.groupRequestParticipantsList(ctx.chatId); } catch (e) { return ctx.reply('Could not read requests: ' + e.message); }
      list = list || [];
      const sub = (ctx.args[0] || '').toLowerCase();
      if (!sub) {
        if (!list.length) return ctx.reply('No pending join requests.');
        return ctx.reply(`⏳ Pending (${list.length}):\n` + list.map((p) => '• @' + wa.num(p.jid || p.id)).join('\n') + `\n\n${ctx.prefix}pending approve all  /  ${ctx.prefix}pending reject all`);
      }
      if (sub === 'approve' || sub === 'reject') {
        if (!list.length) return ctx.reply('Nothing pending.');
        const jids = list.map((p) => p.jid || p.id);
        try {
          await ctx.sock.groupRequestParticipantsUpdate(ctx.chatId, jids, sub === 'approve' ? 'approve' : 'reject');
          return ctx.reply(`✅ ${sub === 'approve' ? 'Approved' : 'Rejected'} ${jids.length} request(s).`);
        } catch (e) { return ctx.reply('Failed: ' + e.message); }
      }
      return ctx.reply(`${ctx.prefix}pending  |  ${ctx.prefix}pending approve all  |  ${ctx.prefix}pending reject all`);
    },
  },
];
