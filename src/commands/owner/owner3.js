// More owner tools: restart, channel (newsletter) follow, extra-quiet mode,
// profile bio, temp cleanup.
const fs = require('fs');
const path = require('path');
const db = require('../../core/db');
const config = require('../../../config');

module.exports = [
  {
    name: 'restart', aliases: ['reboot'], category: 'owner', ownerOnly: true,
    desc: 'Restart the bot process', usage: 'restart now',
    async run(ctx) {
      if ((ctx.args[0] || '').toLowerCase() !== 'now') {
        return ctx.reply(`♻️ This restarts the whole bot.\nRun *${ctx.prefix}restart now* to confirm.`);
      }
      const managed = process.env.OGA_MANAGED === '1';
      await ctx.reply(managed
        ? '♻️ Restarting… back in a few seconds.'
        : "♻️ Shutting down now.\n⚠️ I wasn't started with the auto-restart wrapper, so I'll stay OFF until you start me again.\nFor restart to actually bring me back, run me with:  *npm run start:managed*");
      setTimeout(() => process.exit(managed ? 42 : 0), 1200);
    },
  },
  {
    name: 'setbio', aliases: ['setstatus'], category: 'owner', ownerOnly: true,
    desc: "Set the bot number's About/bio text", usage: 'setbio <text>',
    async run(ctx) {
      if (!ctx.body) return ctx.reply(`${ctx.prefix}setbio <text>`);
      if (typeof ctx.sock.updateProfileStatus !== 'function') return ctx.reply('This build cannot change the bio.');
      try { await ctx.sock.updateProfileStatus(ctx.body.slice(0, 139)); return ctx.reply(`✅ Bio set to:\n_${ctx.body.slice(0, 139)}_`); }
      catch (e) { return ctx.reply('Could not set bio: ' + e.message); }
    },
  },
  {
    name: 'cleartmp', aliases: ['cleartemp'], category: 'owner', ownerOnly: true,
    desc: 'Delete leftover temporary media files', usage: 'cleartmp',
    async run(ctx) {
      const dir = config.media.tmpDir;
      let n = 0;
      try {
        for (const f of fs.readdirSync(dir)) {
          try { fs.unlinkSync(path.join(dir, f)); n++; } catch {}
        }
      } catch {}
      return ctx.reply(`🧹 Cleared ${n} temp file${n === 1 ? '' : 's'}.`);
    },
  },
  {
    name: 'suppress', category: 'owner', ownerOnly: true,
    desc: 'Extra-quiet mode — force presence hidden (reinforces ghost)', usage: 'suppress on|off',
    async run(ctx) {
      const a = (ctx.args[0] || '').toLowerCase();
      if (a === 'on' || a === 'off') {
        const on = a === 'on';
        db.setting('suppress', on); db.save();
        if (on) { ctx.bot.setGhost(true); try { await ctx.sock.sendPresenceUpdate('unavailable'); } catch {} }
        return ctx.reply(`Suppress: *${a.toUpperCase()}*` + (on ? '\n(Ghost mode forced on too: you show offline, no typing, no read receipts.)' : ''));
      }
      return ctx.reply(`Suppress is *${db.setting('suppress') ? 'ON' : 'OFF'}*.\nUse ${ctx.prefix}suppress on / off\n_Ghost mode already hides you; this mostly reinforces it._`);
    },
  },
  {
    name: 'newsletter', aliases: ['channel'], category: 'owner', ownerOnly: true,
    desc: 'Follow / unfollow / info a WhatsApp channel', usage: 'newsletter follow|unfollow|info <channel link or @newsletter id>',
    async run(ctx) {
      const sub = (ctx.args[0] || '').toLowerCase();
      const arg = ctx.args.slice(1).join(' ').trim();
      if (!['follow', 'unfollow', 'info'].includes(sub) || !arg) {
        return ctx.reply(`${ctx.prefix}newsletter follow <link>\n${ctx.prefix}newsletter unfollow <link>\n${ctx.prefix}newsletter info <link>`);
      }
      if (typeof ctx.sock.newsletterMetadata !== 'function') return ctx.reply('This WhatsApp build has no channel support.');
      let jid = /@newsletter$/.test(arg) ? arg : null;
      let md = null;
      try {
        if (!jid) {
          const m = arg.match(/(?:channel\/)([A-Za-z0-9_-]+)/);
          if (!m) return ctx.reply('Give a channel link (https://whatsapp.com/channel/…) or a …@newsletter id.');
          md = await ctx.sock.newsletterMetadata('invite', m[1]);
          jid = md && md.id;
        }
        if (!jid) return ctx.reply('Could not read that channel.');
        if (sub === 'info') {
          if (!md) md = await ctx.sock.newsletterMetadata('jid', jid);
          return ctx.reply(`📣 *${(md && md.name) || 'Channel'}*\n${(md && md.description) || ''}\n\n👥 ${(md && md.subscribers) || '?'} subscribers\n${jid}`);
        }
        if (sub === 'follow') { await ctx.sock.newsletterFollow(jid); return ctx.reply('✅ Following the channel.'); }
        if (sub === 'unfollow') { await ctx.sock.newsletterUnfollow(jid); return ctx.reply('✅ Unfollowed.'); }
      } catch (e) { return ctx.reply('Channel action failed: ' + e.message); }
    },
  },
];
