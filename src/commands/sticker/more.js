// More sticker tools: steal (re-brand a sticker), emoji mix, quote stickers,
// sticker memes, and anime reaction stickers (nekos.best).
const fs = require('fs');
const sharp = require('sharp');
const media = require('../../core/media');
const web = require('../../core/web');
const exif = require('../../core/exif');
const db = require('../../core/db');

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

// Anime reaction: fetch a gif from nekos.best and send it as an animated sticker.
function reaction(name, label) {
  return {
    name, category: 'sticker', desc: `${label} sticker`, usage: `${name} (optionally @someone)`,
    async run(ctx) {
      await ctx.react('⏳');
      try {
        const d = await web.getJSON(`https://nekos.best/api/v2/${name}`, { timeout: 6000 });
        const url = d && d.results && d.results[0] && d.results[0].url;
        if (!url) throw new Error('no result');
        const gif = await web.getBuffer(url, { timeout: 8000 });
        const tmp = media.tmp('gif'); fs.writeFileSync(tmp, gif);
        const webp = await media.toSticker(tmp, 'image/gif');
        await ctx.sendSticker(webp);
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply(`Couldn't fetch a ${name} right now.`); }
    },
  };
}

module.exports = [
  {
    name: 'steal', aliases: ['take'], category: 'sticker',
    desc: 'Re-send a sticker under your own pack name', usage: 'steal PackName | Author  (reply to a sticker)',
    async run(ctx) {
      let saved;
      try { saved = await ctx.saveMedia(); } catch {}
      if (!saved || !saved.file || !/webp|sticker|image/.test(saved.mimetype || '')) return ctx.reply('Reply to a sticker (or image) with ' + ctx.prefix + 'steal Name | Author');
      await ctx.react('⏳');
      try {
        let buf = fs.readFileSync(saved.file);
        if (!/webp/.test(saved.mimetype || '')) buf = await sharp(buf).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp().toBuffer();
        let name = 'Oga', author = '';
        if (ctx.body) { const parts = ctx.body.split('|').map((s) => s.trim()); name = parts[0] || 'Oga'; author = parts[1] || ''; }
        else { const p = db.setting('stickerpack'); if (p && p.on) { name = p.name; author = p.author; } }
        try { buf = await exif.addExif(buf, name, author); } catch {}
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/webp' }, { sendMediaAsSticker: true });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('Could not re-brand that sticker.'); }
    },
  },
  {
    name: 'emojimix', aliases: ['emix'], category: 'sticker',
    desc: 'Mix two emojis into one sticker', usage: 'emojimix 😀 🐶',
    async run(ctx) {
      const emojis = [...(ctx.body || '')].filter((c) => /\p{Extended_Pictographic}/u.test(c));
      if (emojis.length < 2) return ctx.reply(`Give two emojis:\n${ctx.prefix}emojimix 😀 🐶`);
      await ctx.react('⏳');
      try {
        const png = await web.getBuffer(`https://emojik.vercel.app/s/${encodeURIComponent(emojis[0])}_${encodeURIComponent(emojis[1])}?size=512`, { timeout: 10000 });
        const webp = await sharp(png).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp().toBuffer();
        await ctx.bot.sendMedia(ctx.chatId, { buffer: webp, mimetype: 'image/webp' }, { sendMediaAsSticker: true });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply("Those two don't mix (not every pair exists). Try different emojis."); }
    },
  },
  {
    name: 'qc', aliases: ['quotely', 'quotechat'], category: 'sticker',
    desc: 'Turn text into a quote sticker', usage: 'qc <text>   (or reply to a message)',
    async run(ctx) {
      let text = ctx.body;
      if (!text) { try { text = await ctx.quotedText(); } catch {} }
      if (!text) return ctx.reply(`${ctx.prefix}qc <text>  (or reply to a message)`);
      await ctx.react('⏳');
      let photoUrl = '';
      try { photoUrl = (await ctx.sock.profilePictureUrl(ctx.sender, 'image')) || ''; } catch {}
      const payload = {
        type: 'quote', format: 'webp', backgroundColor: '#1b1b1b', width: 512, height: 768, scale: 2,
        messages: [{ entities: [], avatar: true, from: { id: 1, name: ctx.senderName || 'User', photo: photoUrl ? { url: photoUrl } : undefined }, text: text.slice(0, 500), replyMessage: {} }],
      };
      try {
        const r = await fetch('https://bot.lyo.su/quote/generate', { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': web.UA }, body: JSON.stringify(payload) });
        const j = await r.json();
        if (!j || !j.result || !j.result.image) throw new Error('no image');
        const buf = Buffer.from(j.result.image, 'base64');
        const webp = await sharp(buf).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp().toBuffer();
        await ctx.bot.sendMedia(ctx.chatId, { buffer: webp, mimetype: 'image/webp' }, { sendMediaAsSticker: true });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('Quote-sticker service is down right now.'); }
    },
  },
  {
    name: 'smeme', aliases: ['stickermeme'], category: 'sticker',
    desc: 'Sticker meme with top/bottom text', usage: 'smeme top | bottom   (reply to an image)',
    async run(ctx) {
      let saved;
      try { saved = await ctx.saveMedia(); } catch {}
      if (!saved || !saved.file || !/image|webp/.test(saved.mimetype || '')) return ctx.reply('Reply to an image with ' + ctx.prefix + 'smeme top | bottom');
      const [top = '', bottom = ''] = (ctx.body || '').split('|').map((s) => s.trim());
      if (!top && !bottom) return ctx.reply(`${ctx.prefix}smeme top text | bottom text`);
      await ctx.react('⏳');
      try {
        const S = 512;
        const svg = `<svg width="${S}" height="${S}" xmlns="http://www.w3.org/2000/svg">
          <style>.t{fill:#fff;stroke:#000;stroke-width:8px;paint-order:stroke;font-family:Impact,Arial Black,sans-serif;font-weight:900;font-size:52px;text-anchor:middle;}</style>
          ${top ? `<text x="${S / 2}" y="64" class="t">${esc(top.toUpperCase()).slice(0, 40)}</text>` : ''}
          ${bottom ? `<text x="${S / 2}" y="${S - 28}" class="t">${esc(bottom.toUpperCase()).slice(0, 40)}</text>` : ''}
        </svg>`;
        const base = await sharp(fs.readFileSync(saved.file)).resize(S, S, { fit: 'cover' }).toBuffer();
        const webp = await sharp(base).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).webp().toBuffer();
        await ctx.bot.sendMedia(ctx.chatId, { buffer: webp, mimetype: 'image/webp' }, { sendMediaAsSticker: true });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('Could not make that sticker meme.'); }
    },
  },
  reaction('pat', 'Pat'),
  reaction('slap', 'Slap'),
  reaction('hug', 'Hug'),
  reaction('kiss', 'Kiss'),
  reaction('bite', 'Bite'),
  reaction('bonk', 'Bonk'),
  reaction('dance', 'Dance'),
];
