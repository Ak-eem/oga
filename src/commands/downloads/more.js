// More downloaders. Social video sites route through yt-dlp (robust, no API
// key); mediafire + apk + wallpaper use their own free endpoints.
const fs = require('fs');
const media = require('../../core/media');
const web = require('../../core/web');

function firstUrl(ctx) { const m = (ctx.body || '').match(/https?:\/\/\S+/); return m ? m[0] : null; }

async function sendVideo(ctx, url) {
  await ctx.react('⏳');
  const file = await media.ytVideo(url, 720);
  if (!media.sizeOk(file)) { await ctx.react('❌'); return ctx.reply(`That's ${media.sizeMB(file)}MB — over the ${(require('../../../config').media.maxBytes / 1048576) | 0}MB limit.`); }
  await ctx.sendFile(file, { caption: '✅ Downloaded by Oga' });
  await ctx.react('✅');
}

const ytdlpSite = (name, example, aliases = []) => ({
  name, aliases, category: 'downloads', desc: `Download from ${name}`, usage: `${name} <link>`,
  async run(ctx) {
    const url = firstUrl(ctx);
    if (!url) return ctx.reply(`Send a link: ${ctx.prefix}${name} ${example}`);
    try { await sendVideo(ctx, url); }
    catch { await ctx.react('❌'); return ctx.reply('Could not download that — the link may be private, region-locked or unsupported.'); }
  },
});

module.exports = [
  ytdlpSite('threads', 'https://threads.net/...'),
  ytdlpSite('capcut', 'https://capcut.com/...'),
  {
    name: 'mediafire', aliases: ['mf'], category: 'downloads', desc: 'Download a MediaFire file', usage: 'mediafire <link>',
    async run(ctx) {
      const url = firstUrl(ctx);
      if (!url || !/mediafire\.com/i.test(url)) return ctx.reply(`Give a MediaFire link:\n${ctx.prefix}mediafire https://www.mediafire.com/file/...`);
      await ctx.react('⏳');
      try {
        const html = await web.getText(url, { timeout: 25000 });
        const m = html.match(/href="(https?:\/\/download[^"]+)"/i) || html.match(/aria-label="Download file"[^>]*href="([^"]+)"/i);
        const direct = m && m[1];
        if (!direct) { await ctx.react('❌'); return ctx.reply('Could not find the download link (MediaFire may have changed its page).'); }
        const nameM = html.match(/<div class="filename">([^<]+)<\/div>/i);
        const fileName = (nameM && nameM[1].trim()) || 'file';
        const buf = await web.getBuffer(direct, { timeout: 120000 });
        if (buf.length > require('../../../config').media.maxBytes) { await ctx.react('❌'); return ctx.reply(`File is ${(buf.length / 1048576).toFixed(1)}MB — too big to send.`); }
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'application/octet-stream', filename: fileName }, { caption: '✅ ' + fileName });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('MediaFire download failed.'); }
    },
  },
  {
    name: 'apk', aliases: ['playstore'], category: 'downloads', desc: 'Search & download an Android app (APK)', usage: 'apk whatsapp',
    async run(ctx) {
      if (!ctx.body) return ctx.reply(`${ctx.prefix}apk <app name>`);
      await ctx.react('⏳');
      try {
        const d = await web.getJSON(`https://ws75.aptoide.com/api/7/apps/search/query=${encodeURIComponent(ctx.body)}/limit=1`, { timeout: 20000 });
        const app = d && d.datalist && d.datalist.list && d.datalist.list[0];
        if (!app || !app.file || !app.file.path) { await ctx.react('❌'); return ctx.reply('App not found.'); }
        const sizeMB = (app.size || 0) / 1048576;
        if (sizeMB > require('../../../config').media.maxBytes / 1048576) { await ctx.react('❌'); return ctx.reply(`${app.name} is ${sizeMB.toFixed(1)}MB — too big to send here.`); }
        const buf = await web.getBuffer(app.file.path, { timeout: 180000 });
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'application/vnd.android.package-archive', filename: `${app.name}.apk` }, { caption: `📦 *${app.name}*\nv${(app.file && app.file.vername) || '?'} · ${sizeMB.toFixed(1)}MB\n\n⚠️ Install APKs from sources you trust.` });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('APK search failed (the store API may be down).'); }
    },
  },
  {
    name: 'wallpaper', aliases: ['wall', 'wp'], category: 'downloads', desc: 'Find wallpapers', usage: 'wallpaper nature',
    async run(ctx) {
      if (!ctx.body) return ctx.reply(`${ctx.prefix}wallpaper <search>`);
      await ctx.react('🔎');
      try {
        const d = await web.getJSON(`https://wallhaven.cc/api/v1/search?q=${encodeURIComponent(ctx.body)}&sorting=relevance&purity=100&categories=111`, { timeout: 20000 });
        const list = (d && d.data) || [];
        if (!list.length) { await ctx.react('❌'); return ctx.reply('No wallpapers found.'); }
        let sent = 0;
        for (const w of list.slice(0, 4)) {
          try { const buf = await web.getBuffer(w.path || w.thumbs.large, { timeout: 25000 }); await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: sent === 0 ? `🖼️ Wallpapers for "${ctx.body}"` : undefined }); sent++; } catch {}
        }
        if (!sent) { await ctx.react('❌'); return ctx.reply('Could not fetch the images.'); }
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('Wallpaper search failed.'); }
    },
  },
];
