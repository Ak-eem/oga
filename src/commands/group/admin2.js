// Extra group tools that Oga was missing: add a member, list admins, show the
// group id, join by link, leave, and polls.
const wa = require('../../core/wautil');

module.exports = [
  {
    name: 'add', category: 'group', groupOnly: true, adminOnly: true,
    desc: 'Add a member by number', usage: 'add 234801234567',
    async run(ctx) {
      const nums = (ctx.body || '').split(/[,\s]+/).map((n) => n.replace(/\D/g, '')).filter(Boolean);
      if (!nums.length) return ctx.reply('Give a number: ' + ctx.prefix + 'add 2348012345678');
      const jids = nums.map((n) => wa.userJid(n));
      try {
        const res = await ctx.sock.groupParticipantsUpdate(ctx.chatId, jids, 'add');
        const ok = (res || []).filter((r) => r.status === '200').length;
        const failed = (res || []).filter((r) => r.status !== '200');
        let msg = `✅ Added ${ok}/${jids.length}.`;
        if (failed.length) msg += `\n⚠️ ${failed.length} could not be added (privacy settings, or they must join by invite).`;
        return ctx.reply(msg);
      } catch (e) { return ctx.reply('Could not add: ' + e.message); }
    },
  },
  {
    name: 'listadmin', aliases: ['admins', 'listadmins'], category: 'group', groupOnly: true,
    desc: 'List the group admins',
    async run(ctx) {
      const m = ctx.groupMeta || (await ctx.sock.groupMetadata(ctx.chatId));
      const admins = (m.participants || []).filter((p) => p.admin === 'admin' || p.admin === 'superadmin');
      if (!admins.length) return ctx.reply('No admins found.');
      const text = `👑 *Admins of ${m.subject}* (${admins.length}):\n` + admins.map((p) => `• @${wa.num(p.id)}${p.admin === 'superadmin' ? ' (owner)' : ''}`).join('\n');
      return ctx.sock.sendMessage(ctx.chatId, { text, mentions: admins.map((p) => p.id) });
    },
  },
  {
    name: 'groupjid', aliases: ['gjid', 'jid'], category: 'group', groupOnly: true,
    desc: 'Show this group\'s id',
    async run(ctx) { return ctx.reply('🆔 ' + ctx.chatId); },
  },
  {
    name: 'join', category: 'group', ownerOnly: true,
    desc: 'Join a group by invite link', usage: 'join https://chat.whatsapp.com/XXXX',
    async run(ctx) {
      const m = (ctx.body || '').match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/);
      if (!m) return ctx.reply('Give an invite link: ' + ctx.prefix + 'join https://chat.whatsapp.com/XXXX');
      try { await ctx.sock.groupAcceptInvite(m[1]); return ctx.reply('✅ Joined (or request sent).'); }
      catch (e) { return ctx.reply('Could not join: ' + e.message); }
    },
  },
  {
    name: 'leave', aliases: ['leavegc'], category: 'group', groupOnly: true, ownerOnly: true,
    desc: 'Make the bot leave this group',
    async run(ctx) {
      await ctx.reply('👋 Leaving. Bye!');
      try { await ctx.sock.groupLeave(ctx.chatId); } catch (e) { return ctx.reply('Could not leave: ' + e.message); }
    },
  },
  {
    name: 'kickall', category: 'group', groupOnly: true, ownerOnly: true,
    desc: 'Remove every non-admin member (owner only)', usage: 'kickall confirm',
    async run(ctx) {
      if ((ctx.args[0] || '').toLowerCase() !== 'confirm') {
        return ctx.reply(`⚠️ *kickall* removes *everyone who is not an admin* from this group. This cannot be undone.\nRun *${ctx.prefix}kickall confirm* to do it.`);
      }
      const m = ctx.groupMeta || (await ctx.sock.groupMetadata(ctx.chatId));
      const meNum = wa.num(ctx.bot.me || '');
      const victims = (m.participants || [])
        .filter((p) => p.admin !== 'admin' && p.admin !== 'superadmin' && wa.num(p.id) !== meNum)
        .map((p) => p.id);
      if (!victims.length) return ctx.reply('Nobody to remove (everyone left is an admin).');
      await ctx.reply(`👢 Removing ${victims.length} members…`);
      let done = 0;
      for (let i = 0; i < victims.length; i += 5) {
        try { await ctx.sock.groupParticipantsUpdate(ctx.chatId, victims.slice(i, i + 5), 'remove'); done += victims.slice(i, i + 5).length; } catch {}
        await new Promise((r) => setTimeout(r, 1500));
      }
      return ctx.reply(`✅ Removed ${done} member${done === 1 ? '' : 's'}.`);
    },
  },
  {
    name: 'poll', category: 'group', groupOnly: true,
    desc: 'Create a poll', usage: 'poll Question | option1 | option2 | …',
    async run(ctx) {
      const parts = (ctx.body || '').split('|').map((s) => s.trim()).filter(Boolean);
      if (parts.length < 3) return ctx.reply(`${ctx.prefix}poll Question? | option 1 | option 2`);
      const [question, ...options] = parts;
      try {
        await ctx.sock.sendMessage(ctx.chatId, { poll: { name: question, values: options.slice(0, 12), selectableCount: 1 } });
      } catch (e) { return ctx.reply('Could not make the poll: ' + e.message); }
    },
  },
];
