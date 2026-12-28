const db = require('../../core/db');
const wa = require('../../core/wautil');

function targets(ctx) { return [...ctx.mentions]; }

async function meta(ctx) {
  return ctx.groupMeta || (await ctx.sock.groupMetadata(ctx.chatId));
}

module.exports = [
  { name: 'tagall', aliases: ['everyone'], category: 'group', groupOnly: true, adminOnly: true,
    desc: 'Tag everyone in the group', async run(ctx) {
      const m = await meta(ctx);
      const parts = m.participants || [];
      const mentions = parts.map((p) => p.id);
      const text = (ctx.body ? ctx.body + '\n\n' : '📢 Everyone!\n') + parts.map((p) => `@${wa.num(p.id)}`).join(' ');
      return ctx.sock.sendMessage(ctx.chatId, { text, mentions });
    } },
  { name: 'hidetag', aliases: ['htag'], category: 'group', groupOnly: true, adminOnly: true,
    desc: 'Tag everyone silently (no visible @)', async run(ctx) {
      const m = await meta(ctx);
      const mentions = (m.participants || []).map((p) => p.id);
      return ctx.sock.sendMessage(ctx.chatId, { text: ctx.body || '📢', mentions });
    } },
  { name: 'kick', aliases: ['remove'], category: 'group', groupOnly: true, adminOnly: true,
    desc: 'Remove a member', usage: 'kick @user', async run(ctx) {
      const t = targets(ctx);
      if (!t.length) return ctx.reply('Tag who to remove: ' + ctx.prefix + 'kick @user');
      await ctx.sock.groupParticipantsUpdate(ctx.chatId, t, 'remove');
      return ctx.reply('👢 Done.');
    } },
  { name: 'promote', category: 'group', groupOnly: true, adminOnly: true, desc: 'Make admin', usage: 'promote @user',
    async run(ctx) { const t = targets(ctx); if (!t.length) return ctx.reply('Tag a user.'); await ctx.sock.groupParticipantsUpdate(ctx.chatId, t, 'promote'); return ctx.reply('⬆️ Promoted.'); } },
  { name: 'demote', category: 'group', groupOnly: true, adminOnly: true, desc: 'Remove admin', usage: 'demote @user',
    async run(ctx) { const t = targets(ctx); if (!t.length) return ctx.reply('Tag a user.'); await ctx.sock.groupParticipantsUpdate(ctx.chatId, t, 'demote'); return ctx.reply('⬇️ Demoted.'); } },
  { name: 'link', aliases: ['grouplink'], category: 'group', groupOnly: true, adminOnly: true, desc: 'Group invite link',
    async run(ctx) { const code = await ctx.sock.groupInviteCode(ctx.chatId); return ctx.reply('🔗 https://chat.whatsapp.com/' + code); } },
  { name: 'revoke', category: 'group', groupOnly: true, adminOnly: true, desc: 'Reset the invite link',
    async run(ctx) { await ctx.sock.groupRevokeInvite(ctx.chatId); return ctx.reply('🔄 Link reset. Old link is dead.'); } },
  { name: 'setname', aliases: ['setsubject'], category: 'group', groupOnly: true, adminOnly: true, desc: 'Change group name', usage: 'setname New Name',
    async run(ctx) { if (!ctx.body) return ctx.reply('Give a name.'); await ctx.sock.groupUpdateSubject(ctx.chatId, ctx.body); return ctx.reply('✅ Renamed.'); } },
  { name: 'setdesc', category: 'group', groupOnly: true, adminOnly: true, desc: 'Change group description',
    async run(ctx) { await ctx.sock.groupUpdateDescription(ctx.chatId, ctx.body || ''); return ctx.reply('✅ Description updated.'); } },
  { name: 'mute', aliases: ['lock'], category: 'group', groupOnly: true, adminOnly: true, desc: 'Only admins can send',
    async run(ctx) { await ctx.sock.groupSettingUpdate(ctx.chatId, 'announcement'); return ctx.reply('🔒 Only admins can talk now.'); } },
  { name: 'unmute', aliases: ['unlock'], category: 'group', groupOnly: true, adminOnly: true, desc: 'Everyone can send',
    async run(ctx) { await ctx.sock.groupSettingUpdate(ctx.chatId, 'not_announcement'); return ctx.reply('🔓 Everyone can talk now.'); } },
  { name: 'groupinfo', aliases: ['ginfo'], category: 'group', groupOnly: true, desc: 'Group details',
    async run(ctx) {
      const m = await meta(ctx);
      const parts = m.participants || [];
      const admins = parts.filter((p) => p.admin === 'admin' || p.admin === 'superadmin').length;
      const created = m.creation ? new Date(m.creation * 1000).toDateString() : '?';
      return ctx.reply(`👥 *${m.subject}*\nMembers: ${parts.length}\nAdmins: ${admins}\nCreated: ${created}`);
    } },
  { name: 'antilink', category: 'group', groupOnly: true, adminOnly: true, desc: 'Delete group links from members', usage: 'antilink on|off',
    async run(ctx) {
      const g = db.group(ctx.chatId);
      const a = (ctx.args[0] || '').toLowerCase();
      if (a === 'on' || a === 'off') { g.antilink = a === 'on'; db.save(); return ctx.reply(`🔗 Antilink ${a}.`); }
      return ctx.reply(`Antilink is *${g.antilink ? 'on' : 'off'}*. Use ${ctx.prefix}antilink on/off`);
    } },
  { name: 'welcome', category: 'group', groupOnly: true, adminOnly: true, desc: 'Set welcome message (@user for name)', usage: 'welcome Welcome @user!',
    async run(ctx) {
      const g = db.group(ctx.chatId);
      if ((ctx.args[0] || '') === 'off') { g.welcome = ''; db.save(); return ctx.reply('Welcome message off.'); }
      if (!ctx.body) return ctx.reply(`${ctx.prefix}welcome Welcome @user! (or ${ctx.prefix}welcome off)`);
      g.welcome = ctx.body; db.save(); return ctx.reply('✅ Welcome message set.');
    } },
  { name: 'goodbye', category: 'group', groupOnly: true, adminOnly: true, desc: 'Set goodbye message', usage: 'goodbye Bye @user',
    async run(ctx) {
      const g = db.group(ctx.chatId);
      if ((ctx.args[0] || '') === 'off') { g.goodbye = ''; db.save(); return ctx.reply('Goodbye message off.'); }
      if (!ctx.body) return ctx.reply(`${ctx.prefix}goodbye Bye @user (or ${ctx.prefix}goodbye off)`);
      g.goodbye = ctx.body; db.save(); return ctx.reply('✅ Goodbye message set.');
    } },
  { name: 'warn', category: 'group', groupOnly: true, adminOnly: true, desc: 'Warn a member (3 = kick)', usage: 'warn @user',
    async run(ctx) {
      const t = ctx.mentions[0];
      if (!t) return ctx.reply('Tag who to warn.');
      const g = db.group(ctx.chatId);
      g.warns[t] = (g.warns[t] || 0) + 1; db.save();
      if (g.warns[t] >= 3) {
        try { await ctx.sock.groupParticipantsUpdate(ctx.chatId, [t], 'remove'); } catch {}
        g.warns[t] = 0; db.save();
        return ctx.reply(`⚠️ @${wa.num(t)} hit 3 warns — removed.`);
      }
      return ctx.reply(`⚠️ @${wa.num(t)} warned (${g.warns[t]}/3).`);
    } },
  { name: 'warns', category: 'group', groupOnly: true, desc: 'Check warns', usage: 'warns @user',
    async run(ctx) {
      const t = ctx.mentions[0] || ctx.sender;
      const g = db.group(ctx.chatId);
      return ctx.reply(`@${wa.num(t)} has ${g.warns[t] || 0}/3 warns.`);
    } },
  { name: 'resetwarn', category: 'group', groupOnly: true, adminOnly: true, desc: 'Clear a member\'s warns', usage: 'resetwarn @user',
    async run(ctx) {
      const t = ctx.mentions[0];
      if (!t) return ctx.reply('Tag a user.');
      db.group(ctx.chatId).warns[t] = 0; db.save();
      return ctx.reply('✅ Warns cleared.');
    } },
];
