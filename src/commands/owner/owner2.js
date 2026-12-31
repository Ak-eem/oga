// More owner tools: block list, sudo users, bot profile.
const fs = require('fs');
const db = require('../../core/db');
const access = require('../../core/access');
const ownerGuard = require('../../core/ownerGuard');

async function target(ctx) {
  if (ctx.mentions[0]) return ctx.mentions[0];
  try { const q = await ctx.getQuoted(); if (q && q.author) return q.author; } catch {}
  if (!ctx.isGroup) return ctx.chatId; // run inside the person's DM
  return null;
}

module.exports = [
  {
    name: 'block', category: 'owner', ownerOnly: true, desc: 'Block a user on WhatsApp', usage: 'block @user (or reply / in their DM)',
    async run(ctx) {
      const jid = await target(ctx);
      if (!jid) return ctx.reply('Tag someone, reply to their message, or run this inside their chat.');
      if (ownerGuard.isOwnerNumber(ownerGuard.numberOf(jid))) return ctx.reply("I can't block you.");
      try { await ctx.sock.updateBlockStatus(jid, 'block'); return ctx.reply(`🚫 Blocked @${String(jid).split('@')[0]}`); }
      catch (e) { return ctx.reply('Could not block: ' + e.message); }
    },
  },
  {
    name: 'unblock', category: 'owner', ownerOnly: true, desc: 'Unblock a user', usage: 'unblock @user (or reply / in their DM)',
    async run(ctx) {
      const jid = await target(ctx);
      if (!jid) return ctx.reply('Tag someone, reply, or run this inside their chat.');
      try { await ctx.sock.updateBlockStatus(jid, 'unblock'); return ctx.reply(`✅ Unblocked @${String(jid).split('@')[0]}`); }
      catch (e) { return ctx.reply('Could not unblock: ' + e.message); }
    },
  },
  {
    name: 'sudo', category: 'owner', ownerOnly: true, permanentOnly: true, desc: 'Grant owner-level command access to a user', usage: 'sudo add|del|list @user',
    async run(ctx) {
      const sub = (ctx.args[0] || 'list').toLowerCase();
      const list = db.setting('sudo') || [];
      if (sub === 'list') {
        const temp = access.sessions().map((s) => `• ${s.ids[0]} (${Math.ceil((s.until - Date.now()) / 3600000)}h left)`);
        const perm = list.length ? '👑 Sudo users:\n' + list.map((n) => '• ' + n).join('\n') : 'No sudo users yet. Add one: ' + ctx.prefix + 'sudo add @user';
        return ctx.reply(perm + (temp.length ? '\n\n🔓 Temporary (.auth):\n' + temp.join('\n') : ''));
      }
      const jid = ctx.mentions[0] || (ctx.args[1] ? ctx.args[1].replace(/\D/g, '') + '@s.whatsapp.net' : (await target(ctx)));
      if (!jid) return ctx.reply('Tag the user: ' + ctx.prefix + 'sudo add @user');
      const num = String(jid).split('@')[0];
      if (sub === 'add') {
        if (!list.includes(num)) list.push(num);
        db.setting('sudo', list); db.save();
        return ctx.reply(`👑 @${num} is now a sudo user.`);
      }
      if (sub === 'del' || sub === 'remove') {
        db.setting('sudo', list.filter((n) => n !== num)); db.save();
        access.revoke(num);
        return ctx.reply(`Removed @${num} from sudo.`);
      }
      return ctx.reply(`${ctx.prefix}sudo add|del|list @user`);
    },
  },
  {
    name: 'setbotname', category: 'owner', ownerOnly: true, desc: "Change the bot number's WhatsApp name", usage: 'setbotname New Name',
    async run(ctx) {
      if (!ctx.body) return ctx.reply(`${ctx.prefix}setbotname <new name>`);
      try { await ctx.sock.updateProfileName(ctx.body.slice(0, 25)); return ctx.reply(`✅ Name set to *${ctx.body.slice(0, 25)}*`); }
      catch (e) { return ctx.reply('Could not set name: ' + e.message); }
    },
  },
  {
    name: 'setbotpp', aliases: ['setpp'], category: 'owner', ownerOnly: true, desc: "Set the bot number's profile picture", usage: 'setbotpp (reply to / attach an image)',
    async run(ctx) {
      let saved;
      try { saved = await ctx.saveMedia(); } catch {}
      if (!saved || !saved.file) return ctx.reply('Reply to an image (or attach one) with ' + ctx.prefix + 'setbotpp');
      try {
        const buf = fs.readFileSync(saved.file);
        await ctx.sock.updateProfilePicture(ctx.bot.me, buf);
        return ctx.reply('✅ Profile picture updated.');
      } catch (e) { return ctx.reply('Could not set picture: ' + e.message); }
    },
  },
];
