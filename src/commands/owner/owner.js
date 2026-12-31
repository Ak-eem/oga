const config = require('../../../config');
const db = require('../../core/db');
const ownerGuard = require('../../core/ownerGuard');

module.exports = [
  {
    name: 'bot', category: 'owner', ownerOnly: true, groupOnly: true,
    desc: 'Turn the bot on/off in this group', usage: 'bot on | bot off',
    async run(ctx) {
      const a = (ctx.args[0] || '').toLowerCase();
      const g = db.group(ctx.chatId);
      if (a === 'on') { g.enabled = true; db.save(); return ctx.reply('✅ Oga don land. Bot is ON for this group.'); }
      if (a === 'off') { g.enabled = false; db.save(); return ctx.reply('👋 Bot is OFF for this group.'); }
      return ctx.reply(`Bot is currently *${g.enabled ? 'ON' : 'OFF'}* here.\nUse ${ctx.prefix}bot on / ${ctx.prefix}bot off`);
    },
  },
  {
    name: 'mode', category: 'owner', ownerOnly: true,
    desc: 'Who the bot answers', usage: 'mode allowlist|open|private',
    async run(ctx) {
      const a = (ctx.args[0] || '').toLowerCase();
      if (!['allowlist', 'open', 'private'].includes(a)) {
        return ctx.reply(`Current mode: *${db.setting('mode') || config.mode}*\nUse: ${ctx.prefix}mode allowlist | open | private`);
      }
      db.setting('mode', a);
      return ctx.reply(`✅ Mode set to *${a}*.`);
    },
  },
  {
    name: 'public', category: 'owner', ownerOnly: true, desc: 'Let everyone use the bot (mode: open)',
    async run(ctx) { if (!process.env.OGA_CHECK) db.setting('mode', 'open'); return ctx.reply('🌍 *Public mode* — anyone can use the bot, in any chat.'); },
  },
  {
    name: 'self', category: 'owner', ownerOnly: true, desc: 'Only you can use the bot (mode: private)',
    async run(ctx) { if (!process.env.OGA_CHECK) db.setting('mode', 'private'); return ctx.reply('🔒 *Private mode* — only you can use the bot now.'); },
  },
  {
    name: 'private', category: 'owner', ownerOnly: true,
    desc: 'Toggle private mode (ON = owner only, OFF = open to everyone except owner/admin commands)',
    usage: 'private on | private off',
    async run(ctx) {
      const a = (ctx.args[0] || '').toLowerCase();
      if (a === 'on' || a === 'off') {
        const on = a === 'on';
        if (!process.env.OGA_CHECK) db.setting('mode', on ? 'private' : 'open');
        return ctx.reply(on
          ? '🔒 Private mode: *ON* — only the owner can use commands now.'
          : '🌍 Private mode: *OFF* — anyone can use the bot (owner/admin commands stay restricted).');
      }
      const current = (db.setting('mode') || config.mode) === 'private';
      return ctx.reply(`Private mode is *${current ? 'ON' : 'OFF'}* (mode: *${db.setting('mode') || config.mode}*).\nUse ${ctx.prefix}private on / ${ctx.prefix}private off`);
    },
  },
  {
    name: 'setprefix', category: 'owner', ownerOnly: true,
    desc: 'Change the command prefix', usage: 'setprefix !',
    async run(ctx) {
      const p = (ctx.args[0] || '').trim();
      if (!p || p.length > 2) return ctx.reply('Give me 1–2 characters, e.g. ' + ctx.prefix + 'setprefix !');
      db.setting('prefix', p);
      return ctx.reply(`✅ Prefix is now *${p}*`);
    },
  },
  {
    name: 'ban', category: 'owner', ownerOnly: true, desc: 'Block a user from the bot', usage: 'ban (reply or @)',
    async run(ctx) {
      const target = ctx.mentions[0] || (await ctx.getQuoted())?.author;
      if (!target) return ctx.reply('Reply to someone or tag them: ' + ctx.prefix + 'ban @user');
      if (ownerGuard.isOwnerNumber(ownerGuard.numberOf(target))) return ctx.reply("I can't block you.");
      db.user(target).banned = true; db.save();
      return ctx.reply(`🚫 @${target.split('@')[0]} can't use the bot now.`);
    },
  },
  {
    name: 'unban', category: 'owner', ownerOnly: true, desc: 'Unblock a user', usage: 'unban (reply or @)',
    async run(ctx) {
      const target = ctx.mentions[0] || (await ctx.getQuoted())?.author;
      if (!target) return ctx.reply('Reply to someone or tag them.');
      db.user(target).banned = false; db.save();
      return ctx.reply(`✅ @${target.split('@')[0]} is unbanned.`);
    },
  },
  {
    name: 'ghost', category: 'owner', ownerOnly: true,
    desc: 'Hide blue ticks, typing and "online" while the bot runs', usage: 'ghost on | ghost off',
    async run(ctx) {
      const a = (ctx.args[0] || '').toLowerCase();
      if (a === 'on' || a === 'off') {
        ctx.bot.setGhost(a === 'on');
        let note = a === 'on'
          ? '👻 Ghost mode ON. No blue ticks, no "typing…", no "online" from the bot.'
          : '✅ Ghost mode OFF.';
        note += '\n\n_Note: the single grey tick (delivered) is sent by WhatsApp itself the moment a message reaches your phone — no bot can stop that. To also hide your own read receipts and last-seen, use WhatsApp Settings → Privacy._';
        return ctx.reply(note);
      }
      return ctx.reply(`Ghost mode is *${ctx.bot.ghost ? 'ON' : 'OFF'}*.\nUse ${ctx.prefix}ghost on / ${ctx.prefix}ghost off`);
    },
  },
  {
    name: 'vv', aliases: ['viewonce', 'reveal'], category: 'owner', ownerOnly: true,
    desc: 'Re-send a view-once photo/video/voice to you', usage: 'vv (reply to the view-once)',
    async run(ctx) {
      const vo = require('../../core/viewonce');
      try {
        const got = await vo.resolveViewOnce(ctx.m, 'vv', (t) => ctx.reply(t));
        if (got) await ctx.sock.sendMessage(ctx.chatId, vo.toPayload(got), { quoted: ctx.m });
      } catch (e) {
        console.error('[vv]', e?.message || e);
        return ctx.reply('❌ Error revealing view-once: ' + (e.message || 'unknown error'));
      }
    },
  },
  {
    name: 'broadcast', aliases: ['bc'], category: 'owner', ownerOnly: true,
    desc: 'Send a message to your chats ONE AT A TIME (paced, with gaps)',
    usage: 'broadcast <message>  |  broadcast groups <message>  |  broadcast confirm  |  broadcast cancel',
    async run(ctx) {
      const store = require('../../core/store');
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const key = ctx.bot.id;
      const a0 = (ctx.args[0] || '').toLowerCase();

      if (a0 === 'cancel') { _bcPending.delete(key); return ctx.reply('Broadcast cancelled.'); }

      if (a0 === 'confirm') {
        const p = _bcPending.get(key);
        if (!p) return ctx.reply(`Nothing staged. First: ${ctx.prefix}broadcast <message>`);
        _bcPending.delete(key);
        await ctx.reply(`🚀 Broadcasting to ${p.targets.length}… going out slowly, one by one. I'll ping you when done.`);
        let sent = 0, failed = 0;
        for (const jid of p.targets) {
          try { await ctx.bot.sendText(jid, p.text); sent++; }
          catch { failed++; }
          await sleep(4000 + Math.floor(Math.random() * 5000)); // 4–9s human gap, on top of anti-ban pacing
          if (sent && sent % 20 === 0) { try { await ctx.bot.sendText(ctx.bot.me, `📣 Broadcast: ${sent}/${p.targets.length} sent…`); } catch {} }
        }
        try { await ctx.bot.sendText(ctx.bot.me, `✅ Broadcast done: ${sent} sent, ${failed} failed.`); } catch {}
        return;
      }

      let includeGroups = false;
      let text = ctx.body;
      if (a0 === 'groups') { includeGroups = true; text = ctx.body.replace(/^groups\s*/i, ''); }
      if (!text || !text.trim()) {
        return ctx.reply(`📣 *Broadcast*\n${ctx.prefix}broadcast <message>   — to your DMs\n${ctx.prefix}broadcast groups <message>   — include groups\n${ctx.prefix}broadcast confirm / cancel`);
      }

      const self = ctx.bot.me;
      const targets = store.chats(ctx.bot.id)
        .filter((c) => includeGroups ? true : !c.group)
        .map((c) => c.jid)
        .filter((j) => j && j !== self && j !== 'status@broadcast' &&
          (j.endsWith('@s.whatsapp.net') || (includeGroups && j.endsWith('@g.us'))));

      if (!targets.length) return ctx.reply('No chats to send to yet (the bot is still learning your chats). Try again once it has synced.');
      _bcPending.set(key, { text, targets });
      return ctx.reply(
        `📣 Ready to broadcast to *${targets.length}* ${includeGroups ? 'chats (incl. groups)' : 'people'}.\n` +
        `Messages go out *one at a time* with human gaps — slower, but far safer.\n\n` +
        `⚠️ *Mass-sending is the #1 way a number gets banned.* Only broadcast to people who expect to hear from you.\n\n` +
        `✅ Start:  *${ctx.prefix}broadcast confirm*\n❌ Stop:  *${ctx.prefix}broadcast cancel*`);
    },
  },
];

// Staged broadcasts awaiting confirmation: botId -> { text, targets }
const _bcPending = new Map();
