const media = require('../../core/media');
const config = require('../../../config');

async function needMedia(ctx) {
  const m = await ctx.saveMedia();
  if (!m) { await ctx.reply('Send or reply to an image/video with ' + ctx.prefix + ctx.command); return null; }
  return m;
}

async function sharpEdit(ctx, fn) {
  const m = await needMedia(ctx);
  if (!m) return;
  if (!/image/.test(m.mimetype)) return ctx.reply('That one na for images.');
  const sharp = require('sharp');
  const out = media.tmp('png');
  await fn(sharp(m.file)).png().toFile(out);
  return ctx.sendFile(out);
}

module.exports = [
  {
    name: 'sticker', aliases: ['s'], category: 'sticker', desc: 'Make a sticker from an image/video',
    async run(ctx) {
      const m = await needMedia(ctx);
      if (!m) return;
      if (!media.sizeOk(m.file)) return ctx.reply('That file is too big.');
      await ctx.react('⏳');
      const webp = await media.toSticker(m.file, m.mimetype);
      await ctx.sendSticker(webp);
      await ctx.react('✅');
    },
  },
  {
    name: 'toimg', aliases: ['toimage'], category: 'sticker', desc: 'Sticker back to an image',
    async run(ctx) {
      const m = await needMedia(ctx);
      if (!m) return;
      const png = await media.stickerToImage(m.file);
      return ctx.sendFile(png);
    },
  },
  {
    name: 'tomp3', aliases: ['toaudio'], category: 'sticker', desc: 'Pull audio out of a video',
    async run(ctx) {
      const m = await needMedia(ctx);
      if (!m) return;
      await ctx.react('⏳');
      const mp3 = await media.toMp3(m.file);
      await ctx.sendFile(mp3, { sendAudioAsVoice: false });
      await ctx.react('✅');
    },
  },
  { name: 'grayscale', aliases: ['gray', 'bw'], category: 'sticker', desc: 'Black & white an image',
    async run(ctx) { return sharpEdit(ctx, (s) => s.grayscale()); } },
  { name: 'blur', category: 'sticker', desc: 'Blur an image',
    async run(ctx) { return sharpEdit(ctx, (s) => s.blur(8)); } },
  { name: 'invert', aliases: ['negative'], category: 'sticker', desc: 'Invert image colours',
    async run(ctx) { return sharpEdit(ctx, (s) => s.negate()); } },
  { name: 'circle', category: 'sticker', desc: 'Crop an image into a circle',
    async run(ctx) {
      const m = await needMedia(ctx);
      if (!m) return;
      if (!/image/.test(m.mimetype)) return ctx.reply('Images only.');
      const sharp = require('sharp');
      const size = 512;
      const mask = Buffer.from(`<svg><circle cx="${size/2}" cy="${size/2}" r="${size/2}" fill="#fff"/></svg>`);
      const out = media.tmp('png');
      await sharp(m.file).resize(size, size, { fit: 'cover' })
        .composite([{ input: mask, blend: 'dest-in' }]).png().toFile(out);
      return ctx.sendFile(out);
    } },
];
