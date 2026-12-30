// Network tools built on free, no-key endpoints.
const fs = require('fs');
const web = require('../../core/web');

const isLang = (s) => /^[a-z]{2,3}$/i.test(s || '');

async function googleTranslate(text, to) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(text)}`;
  const d = await web.getJSON(url);
  if (!Array.isArray(d) || !Array.isArray(d[0])) throw new Error('bad response');
  return d[0].map((seg) => (seg && seg[0]) || '').join('');
}
async function myMemoryTranslate(text, to) {
  const d = await web.getJSON(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent('en|' + to)}`);
  const t = d && d.responseData && d.responseData.translatedText;
  if (!t) throw new Error('no translation');
  return t;
}

module.exports = [
  {
    name: 'translate', aliases: ['trt', 'tr'], category: 'tools',
    desc: 'Translate text (reply to a message, or type it)',
    usage: 'translate <lang> <text>   e.g. translate fr good morning',
    async run(ctx) {
      let args = ctx.args.slice();
      let to = 'en';
      if (isLang(args[0])) { to = args.shift().toLowerCase(); }
      let text = args.join(' ').trim();
      if (!text) { try { text = (await ctx.quotedText()) || ''; } catch {} }
      if (!text) return ctx.reply(`What should I translate?\n${ctx.prefix}translate fr good morning\n(or reply to a message with ${ctx.prefix}translate es)`);
      await ctx.react('🌐');
      try {
        let out;
        try { out = await googleTranslate(text, to); }
        catch { out = await myMemoryTranslate(text, to); }
        await ctx.react('✅');
        return ctx.reply(`🌐 *Translation (${to})*\n${out}`);
      } catch {
        await ctx.react('❌');
        return ctx.reply('Translation service is unreachable right now. Try again shortly.');
      }
    },
  },
  {
    name: 'lyrics', aliases: ['lyric'], category: 'tools',
    desc: 'Get song lyrics',
    usage: 'lyrics <artist> - <title>   e.g. lyrics adele - hello',
    async run(ctx) {
      const body = (ctx.body || '').trim();
      if (!body) return ctx.reply(`Give an artist and title:\n${ctx.prefix}lyrics adele - hello`);
      const m = body.match(/^(.+?)\s*-\s*(.+)$/);
      if (!m) return ctx.reply(`Use the format *artist - title*:\n${ctx.prefix}lyrics coldplay - yellow`);
      const artist = m[1].trim();
      const title = m[2].trim();
      if (!artist || !title) return ctx.reply(`Use the format *artist - title*:\n${ctx.prefix}lyrics coldplay - yellow`);
      await ctx.react('🎤');
      try {
        let lyr = '';
        let err = null;
        try {
          const d = await web.getJSON(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`);
          lyr = ((d && d.lyrics) || '').trim();
        } catch (e) { err = e; }
        if (!lyr) {
          try {
            const d = await web.getJSON(`https://lrclib.net/api/search?artist_name=${encodeURIComponent(artist)}&track_name=${encodeURIComponent(title)}`);
            const hit = (Array.isArray(d) ? d : []).find((r) => r && typeof r.plainLyrics === 'string' && r.plainLyrics.trim());
            if (hit) lyr = hit.plainLyrics.trim();
            err = null;
          } catch (e) { err = e; }
        }
        if (!lyr) {
          await ctx.react('❌');
          if (err) return ctx.reply(`Could not fetch lyrics (${err.message}). Try artist - title.`);
          return ctx.reply(`No lyrics found for *${artist} - ${title}*.`);
        }
        await ctx.react('✅');
        const capped = lyr.length > 3500 ? lyr.slice(0, 3500) + '\n\n…(truncated)' : lyr;
        return ctx.reply(`🎶 *${artist} — ${title}*\n\n${capped}`);
      } catch (err) {
        await ctx.react('❌');
        return ctx.reply(`Could not fetch lyrics (${err.message}). Try artist - title.`);
      }
    },
  },
  {
    name: 'tts', aliases: ['say'], category: 'tools',
    desc: 'Text to speech (voice note)',
    usage: 'tts <lang?> <text>   e.g. tts hello there  /  tts fr bonjour',
    async run(ctx) {
      let args = ctx.args.slice();
      let lang = 'en';
      if (isLang(args[0]) && args.length > 1) lang = args.shift().toLowerCase();
      let text = args.join(' ').trim();
      if (!text) { try { text = (await ctx.quotedText()) || ''; } catch {} }
      if (!text) return ctx.reply(`What should I say?\n${ctx.prefix}tts hello there`);
      text = text.slice(0, 200); // Google TTS per-request limit
      await ctx.react('🔊');
      try {
        const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text)}`;
        const buf = await web.getBuffer(url, { headers: { Referer: 'https://translate.google.com/' } });
        if (!buf || buf.length < 400) throw new Error('empty audio');
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'audio/mpeg' }, { sendAudioAsVoice: true });
        await ctx.react('✅');
      } catch {
        await ctx.react('❌');
        return ctx.reply('Text-to-speech failed. Keep it short and try again.');
      }
    },
  },
  {
    name: 'tourl', aliases: ['upload', 'geturl'], category: 'tools',
    desc: 'Upload a file and get a shareable link', usage: 'tourl (reply to / attach an image, video, audio or file)',
    async run(ctx) {
      let saved;
      try { saved = await ctx.saveMedia(); } catch {}
      if (!saved || !saved.file) return ctx.reply('Reply to or attach a file with ' + ctx.prefix + 'tourl');
      await ctx.react('⏳');
      try {
        const buf = fs.readFileSync(saved.file);
        const ext = (saved.mimetype && saved.mimetype.split('/')[1] || 'bin').split(';')[0].replace('jpeg', 'jpg');
        const form = new FormData();
        form.append('reqtype', 'fileupload');
        form.append('fileToUpload', new Blob([buf], { type: saved.mimetype || 'application/octet-stream' }), `file.${ext}`);
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 45000);
        let url;
        try {
          const r = await fetch('https://catbox.moe/user/api.php', { method: 'POST', body: form, headers: { 'User-Agent': web.UA }, signal: ctrl.signal });
          url = (await r.text()).trim();
        } finally { clearTimeout(t); }
        if (!/^https?:\/\//.test(url)) throw new Error('upload rejected');
        await ctx.react('✅');
        return ctx.reply('🔗 ' + url);
      } catch { await ctx.react('❌'); return ctx.reply('Upload failed — try a smaller file or again later.'); }
    },
  },
];
