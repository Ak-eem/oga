// More utilities: audio → voice note, read-more hider, recipe search, YouTube search.
const fs = require('fs');
const config = require('../../../config');
const media = require('../../core/media');
const web = require('../../core/web');

module.exports = [
  {
    name: 'tovn', aliases: ['tovoice', 'ptt'], category: 'tools',
    desc: 'Turn an audio/video into a voice note', usage: 'tovn (reply to / attach audio or video)',
    async run(ctx) {
      let saved;
      try { saved = await ctx.saveMedia(); } catch {}
      if (!saved || !saved.file || !/audio|video/.test(saved.mimetype || '')) return ctx.reply('Reply to an audio or video with ' + ctx.prefix + 'tovn');
      await ctx.react('⏳');
      try {
        const out = media.tmp('ogg');
        await media.run(config.bin.ffmpeg, ['-y', '-i', saved.file, '-c:a', 'libopus', '-b:a', '128k', '-ar', '48000', '-ac', '1', out]);
        const buf = fs.readFileSync(out);
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'audio/ogg; codecs=opus' }, { sendAudioAsVoice: true });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('Could not convert that (ffmpeg needed).'); }
    },
  },
  {
    name: 'readmore', aliases: ['hidetext', 'rm'], category: 'tools',
    desc: 'Hide text behind WhatsApp\'s "Read more"', usage: 'readmore visible text | hidden text',
    async run(ctx) {
      if (!ctx.body) return ctx.reply(`${ctx.prefix}readmore shown text | hidden text`);
      const [shown, ...rest] = ctx.body.split('|');
      const hidden = rest.join('|').trim();
      const head = (shown || '📖 Read more').trim();
      const tail = hidden || head;
      return ctx.reply(head + '\u200e'.repeat(4000) + '\n' + tail);
    },
  },
  {
    name: 'recipe', aliases: ['food', 'meal'], category: 'tools',
    desc: 'Find a recipe', usage: 'recipe jollof rice',
    async run(ctx) {
      if (!ctx.body) return ctx.reply(`${ctx.prefix}recipe <dish>`);
      await ctx.react('🔎');
      try {
        const d = await web.getJSON(`https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(ctx.body)}`, { timeout: 15000 });
        const m = d && d.meals && d.meals[0];
        if (!m) { await ctx.react('❌'); return ctx.reply('No recipe found. Try a simpler name.'); }
        const ings = [];
        for (let i = 1; i <= 20; i++) { const ing = m[`strIngredient${i}`], q = m[`strMeasure${i}`]; if (ing && ing.trim()) ings.push(`• ${q ? q.trim() + ' ' : ''}${ing.trim()}`); }
        const steps = (m.strInstructions || '').slice(0, 1400);
        const card = `🍲 *${m.strMeal}*\n${m.strArea ? `🌍 ${m.strArea}` : ''}${m.strCategory ? ` · ${m.strCategory}` : ''}\n\n*Ingredients*\n${ings.join('\n')}\n\n*Method*\n${steps}${m.strYoutube ? `\n\n▶️ ${m.strYoutube}` : ''}`;
        if (m.strMealThumb) { try { const buf = await web.getBuffer(m.strMealThumb); await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card.slice(0, 1024) }); if (card.length > 1024) await ctx.reply(card.slice(1024)); await ctx.react('✅'); return; } catch {} }
        await ctx.reply(card); await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('Recipe lookup failed.'); }
    },
  },
  {
    name: 'ytsearch', aliases: ['yts'], category: 'tools',
    desc: 'Search YouTube', usage: 'ytsearch burna boy last last',
    async run(ctx) {
      if (!ctx.body) return ctx.reply(`${ctx.prefix}ytsearch <query>`);
      await ctx.react('🔎');
      try {
        const { stdout } = await media.run(config.bin.ytdlp, ['--flat-playlist', '--dump-json', `ytsearch6:${ctx.body}`], { timeout: 45000 });
        const items = stdout.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
        if (!items.length) { await ctx.react('❌'); return ctx.reply('No results.'); }
        const out = items.slice(0, 6).map((v, i) => {
          const mins = v.duration ? `${Math.floor(v.duration / 60)}:${String(Math.round(v.duration % 60)).padStart(2, '0')}` : '';
          return `${i + 1}. *${(v.title || '').slice(0, 70)}*\n   ${v.uploader || ''}${mins ? ' · ' + mins : ''}\n   https://youtu.be/${v.id}`;
        }).join('\n\n');
        await ctx.reply(`🔎 *YouTube:* ${ctx.body}\n\n${out}\n\n_Download one:_ ${ctx.prefix}ytmp3 <link>  ·  ${ctx.prefix}ytmp4 <link>`);
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('YouTube search failed (yt-dlp needed).'); }
    },
  },
];
