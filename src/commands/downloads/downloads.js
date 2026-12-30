const media = require('../../core/media');

function firstUrl(ctx) {
  const m = (ctx.body || '').match(/https?:\/\/\S+/);
  return m ? m[0] : null;
}

async function sendVideo(ctx, url, height = 720) {
  await ctx.react('⏳');
  const file = await media.ytVideo(url, height);
  if (!media.sizeOk(file)) { await ctx.react('❌'); return ctx.reply(`Video is ${media.sizeMB(file)}MB — over the limit. Try a shorter one.`); }
  await ctx.sendFile(await toH264(file), { caption: '✅ Downloaded by Oga' });
  await ctx.react('✅');
}
async function sendAudio(ctx, url) {
  await ctx.react('⏳');
  const file = await media.ytAudio(url);
  if (!media.sizeOk(file)) { await ctx.react('❌'); return ctx.reply(`Audio is ${media.sizeMB(file)}MB — too big.`); }
  await ctx.sendFile(file);
  await ctx.react('✅');
}

const videoSite = (name, example) => ({
  name, category: 'downloads', desc: `Download a ${name} video`, usage: `${name} <link>`,
  async run(ctx) {
    const url = firstUrl(ctx);
    if (!url) return ctx.reply(`Send a link: ${ctx.prefix}${name} ${example}`);
    try { await sendVideo(ctx, url); }
    catch (e) { await ctx.react('❌'); return ctx.reply('Could not download that. The link may be private or unsupported.'); }
  },
});

module.exports = [
  videoSite('tiktok', 'https://tiktok.com/...'),
  videoSite('instagram', 'https://instagram.com/reel/...'),
  videoSite('facebook', 'https://facebook.com/...'),
  videoSite('x', 'https://x.com/.../status/...'),
  videoSite('pinterest', 'https://pin.it/...'),
  {
    name: 'twitter', aliases: ['tweet'], category: 'downloads', desc: 'Download a Twitter/X video',
    async run(ctx) {
      const url = firstUrl(ctx);
      if (!url) return ctx.reply(`${ctx.prefix}twitter <link>`);
      try { await sendVideo(ctx, url); } catch { await ctx.react('❌'); return ctx.reply('Could not download that.'); }
    },
  },
  {
    name: 'ytmp4', aliases: ['video'], category: 'downloads', desc: 'YouTube video (mp4)', usage: 'ytmp4 <link>',
    async run(ctx) {
      const url = firstUrl(ctx);
      if (!url) return ctx.reply(`${ctx.prefix}ytmp4 <youtube link>`);
      try { await sendVideo(ctx, url); } catch { await ctx.react('❌'); return ctx.reply('Download failed.'); }
    },
  },
  {
    name: 'ytmp3', aliases: ['ytaudio'], category: 'downloads', desc: 'YouTube audio (mp3)', usage: 'ytmp3 <link>',
    async run(ctx) {
      const url = firstUrl(ctx);
      if (!url) return ctx.reply(`${ctx.prefix}ytmp3 <youtube link>`);
      try { await sendAudio(ctx, url); } catch { await ctx.react('❌'); return ctx.reply('Download failed.'); }
    },
  },
  {
    name: 'play', aliases: ['song'], category: 'downloads', desc: 'Search & send a song as mp3', usage: 'play burna last last',
    async run(ctx) {
      if (!ctx.body) return ctx.reply(`${ctx.prefix}play <song name>`);
      await ctx.react('⏳');
      try {
        const file = await media.playSong(ctx.body);
        if (!media.sizeOk(file)) { await ctx.react('❌'); return ctx.reply('That track is too big.'); }
        await ctx.sendFile(file);
        await ctx.react('✅');
      } catch (e) {
        console.error('[play] failed:', (e && e.stack) || e);
        await ctx.react('❌');
        return ctx.reply('Could not find that song.');
      }
    },
  },
  {
    name: 'soundcloud', aliases: ['sc'], category: 'downloads', desc: 'Download SoundCloud audio', usage: 'soundcloud <link>',
    async run(ctx) {
      const url = firstUrl(ctx);
      if (!url) return ctx.reply(`${ctx.prefix}soundcloud <link>`);
      try { await sendAudio(ctx, url); } catch { await ctx.react('❌'); return ctx.reply('Download failed.'); }
    },
  },
];

// transcode to H.264/AAC so WhatsApp Desktop on Windows can play it
async function toH264(file) {
  try {
    const { execFile } = require('child_process');
    const cfg = require('../../../config');
    const bin = (cfg && cfg.bin && cfg.bin.ffmpeg) || 'ffmpeg';
    const out = file.replace(/.mp4$/i, '') + '-h264.mp4';
    const args = ['-y', '-i', file, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out];
    await new Promise((res, rej) => execFile(bin, args, { timeout: 240000, maxBuffer: 1 << 24 }, (e, so, se) => e ? rej(new Error(String(se || e.message).slice(0, 400))) : res()));
    return out;
  } catch (e) {
    console.error('[h264]', String(e));
    return file;
  }
}
