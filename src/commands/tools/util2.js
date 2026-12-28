// Small utilities: QR codes, GitHub repo info, view-once-to-DM, image→sticker crop.
const fs = require('fs');
const QRCode = require('qrcode');
const sharp = require('sharp');
const web = require('../../core/web');

module.exports = [
  {
    name: 'qr', aliases: ['qrcode'], category: 'tools', desc: 'Make a QR code', usage: 'qr <text or link>',
    async run(ctx) {
      if (!ctx.body) return ctx.reply(`${ctx.prefix}qr <text or link>`);
      try {
        const buf = await QRCode.toBuffer(ctx.body, { width: 512, margin: 2 });
        return ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/png' }, { caption: '📱 ' + ctx.body.slice(0, 60) });
      } catch (e) { return ctx.reply('Could not make a QR for that.'); }
    },
  },
  {
    name: 'github', aliases: ['repo'], category: 'tools', desc: 'GitHub repo info', usage: 'github owner/repo',
    async run(ctx) {
      let s = (ctx.body || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/$/, '');
      if (!s || !s.includes('/')) return ctx.reply(`Give a repo as owner/repo:\n${ctx.prefix}github mruniquehacker/KnightBot-Mini`);
      await ctx.react('🔎');
      try {
        const r = await web.getJSON(`https://api.github.com/repos/${encodeURIComponent(s.split('/')[0])}/${encodeURIComponent(s.split('/')[1])}`, { headers: { Accept: 'application/vnd.github+json' } });
        if (!r || !r.full_name) { await ctx.react('❌'); return ctx.reply('Repo not found.'); }
        await ctx.react('✅');
        return ctx.reply(
          `🐙 *${r.full_name}*\n${r.description || ''}\n\n` +
          `⭐ Stars: *${r.stargazers_count}*  ·  🍴 Forks: *${r.forks_count}*\n` +
          `🐞 Issues: *${r.open_issues_count}*  ·  👀 Watchers: *${r.watchers_count}*\n` +
          `${r.language ? `🧑‍💻 ${r.language}\n` : ''}` +
          `${r.license && r.license.spdx_id ? `📄 ${r.license.spdx_id}\n` : ''}` +
          `📅 Updated ${new Date(r.updated_at).toLocaleDateString()}\n\n${r.html_url}`);
      } catch { await ctx.react('❌'); return ctx.reply('GitHub lookup failed.'); }
    },
  },
  {
    name: 'vv2', category: 'owner', ownerOnly: true, desc: 'Send a view-once to your DM (quietly)', usage: 'vv2 (reply to the view-once)',
    async run(ctx) {
      const vo = require('../../core/viewonce');
      try {
        const got = await vo.resolveViewOnce(ctx.m, 'vv2', (t) => ctx.reply(t));
        if (!got) return;
        await ctx.sock.sendMessage(ctx.bot.me, vo.toPayload(got));
        if (ctx.chatId !== ctx.bot.me) await ctx.react('✅');
      } catch (e) {
        console.error('[vv2]', e?.message || e);
        return ctx.reply('❌ Error revealing view-once: ' + (e.message || 'unknown error'));
      }
    },
  },
  {
    name: 'crop', category: 'tools', desc: 'Crop an image to a square sticker', usage: 'crop (reply to / attach an image)',
    async run(ctx) {
      let saved;
      try { saved = await ctx.saveMedia(); } catch {}
      if (!saved || !saved.file || !/image/.test(saved.mimetype || '')) return ctx.reply('Reply to an image with ' + ctx.prefix + 'crop');
      await ctx.react('⏳');
      try {
        const buf = await sharp(fs.readFileSync(saved.file)).resize(512, 512, { fit: 'cover' }).webp().toBuffer();
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/webp' }, { sendMediaAsSticker: true });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('Could not crop that image.'); }
    },
  },
  {
    name: 'zoom', aliases: ['enhance', 'hd', 'upscale'], category: 'tools',
    desc: 'Enlarge a small/blurry image (2×) and sharpen it', usage: 'zoom (reply to / attach an image)',
    async run(ctx) {
      let saved;
      try { saved = await ctx.saveMedia(); } catch {}
      if (!saved || !saved.file || !/image/.test(saved.mimetype || '')) return ctx.reply('Reply to an image with ' + ctx.prefix + 'zoom');
      await ctx.react('⏳');
      try {
        const img = sharp(fs.readFileSync(saved.file));
        const meta = await img.metadata();
        const w = Math.min((meta.width || 512) * 2, 2048);
        const buf = await img.resize(w, null, { kernel: 'lanczos3' }).sharpen({ sigma: 1.2 }).modulate({ saturation: 1.05 }).png().toBuffer();
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/png' }, {
          caption: "🔍 Enlarged 2× & sharpened.\n_(Local enhance: bigger and cleaner — it can't invent detail that isn't in the photo.)_",
        });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('Could not process that image.'); }
    },
  },
  {
    name: 'ssweb', aliases: ['screenshot', 'ss'], category: 'tools',
    desc: 'Screenshot a web page', usage: 'ssweb <url>',
    async run(ctx) {
      let url = (ctx.body || '').trim();
      if (!url) return ctx.reply(`${ctx.prefix}ssweb https://example.com`);
      if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
      await ctx.react('📸');
      // Free, no-key renderers. The page URL (not your data) is sent to them.
      const endpoints = [
        `https://image.thum.io/get/width/1280/crop/1600/noanimate/${url}`,
        `https://s0.wp.com/mshots/v1/${encodeURIComponent(url)}?w=1280`,
      ];
      for (const ep of endpoints) {
        try {
          const buf = await web.getBuffer(ep, { timeout: 30000 });
          if (buf && buf.length > 3000) {
            await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/png' }, { caption: '🖥️ ' + url });
            await ctx.react('✅');
            return;
          }
        } catch {}
      }
      await ctx.react('❌');
      return ctx.reply('Could not screenshot that page (it may block renderers, or the service is down).');
    },
  },
];
