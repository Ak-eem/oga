const db = require('../../core/db');
const web = require('../../core/web'); // has a timeout; the local getJSON() below does not

async function getJSON(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'oga-bot' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function getText(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'oga-bot' } });
  return r.text();
}

function parseDuration(s) {
  // e.g. 10m, 1h30m, 45s, 2d
  const re = /(\d+)\s*(d|h|m|s)/gi; let ms = 0, m;
  while ((m = re.exec(s))) {
    const n = +m[1]; const u = m[2].toLowerCase();
    ms += n * (u === 'd' ? 86400000 : u === 'h' ? 3600000 : u === 'm' ? 60000 : 1000);
  }
  return ms;
}

module.exports = [
  {
    name: 'calc', aliases: ['math'], category: 'tools', desc: 'Do a calculation', usage: 'calc 12*(3+4)',
    async run(ctx) {
      const expr = ctx.body;
      if (!expr) return ctx.reply('e.g. ' + ctx.prefix + 'calc 12*(3+4)');
      if (!/^[-+*/%.()\d\s]+$/.test(expr)) return ctx.reply('Numbers and + - * / % ( ) only.');
      try {
        const val = Function('"use strict";return (' + expr + ')')();
        return ctx.reply(`${expr} = *${val}*`);
      } catch { return ctx.reply("That no be valid maths."); }
    },
  },
  {
    name: 'weather', category: 'tools', desc: 'Weather for a place', usage: 'weather Lagos',
    async run(ctx) {
      const place = ctx.body;
      if (!place) return ctx.reply('e.g. ' + ctx.prefix + 'weather Lagos');
      const geo = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1`);
      if (!geo.results || !geo.results.length) return ctx.reply("I can't find that place.");
      const { latitude, longitude, name, country } = geo.results[0];
      const w = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code`);
      const c = w.current;
      return ctx.reply(`🌤️ *${name}, ${country}*\nTemp: ${c.temperature_2m}°C\nHumidity: ${c.relative_humidity_2m}%\nWind: ${c.wind_speed_10m} km/h`);
    },
  },
  {
    name: 'currency', aliases: ['convert', 'fx'], category: 'tools', desc: 'Convert money', usage: 'currency 100 usd ngn',
    async run(ctx) {
      const [amt, from, to] = ctx.args;
      if (!amt || !from || !to) return ctx.reply('e.g. ' + ctx.prefix + 'currency 100 usd ngn');
      const data = await getJSON(`https://open.er-api.com/v6/latest/${from.toUpperCase()}`);
      if (data.result !== 'success') return ctx.reply('Currency not found.');
      const rate = data.rates[to.toUpperCase()];
      if (!rate) return ctx.reply('Target currency not found.');
      const out = (parseFloat(amt) * rate).toLocaleString(undefined, { maximumFractionDigits: 2 });
      return ctx.reply(`💱 ${amt} ${from.toUpperCase()} = *${out} ${to.toUpperCase()}*`);
    },
  },
  {
    name: 'define', aliases: ['dict'], category: 'tools', desc: 'Dictionary meaning', usage: 'define serendipity',
    async run(ctx) {
      const w = ctx.args[0];
      if (!w) return ctx.reply('e.g. ' + ctx.prefix + 'define grit');
      try {
        const d = await getJSON(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w)}`);
        const m = d[0].meanings[0];
        return ctx.reply(`📖 *${d[0].word}* (${m.partOfSpeech})\n${m.definitions[0].definition}`);
      } catch { return ctx.reply("No definition found."); }
    },
  },
  {
    name: 'wiki', category: 'tools', desc: 'Wikipedia summary', usage: 'wiki Nigeria',
    async run(ctx) {
      const q = ctx.body;
      if (!q) return ctx.reply('e.g. ' + ctx.prefix + 'wiki Afrobeats');
      try {
        const d = await getJSON(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(q)}`);
        return ctx.reply(`📚 *${d.title}*\n${d.extract}`);
      } catch { return ctx.reply("Nothing found on Wikipedia."); }
    },
  },
  {
    name: 'shorturl', aliases: ['short'], category: 'tools', desc: 'Shorten a link', usage: 'shorturl https://...',
    async run(ctx) {
      const u = ctx.args[0];
      if (!u || !/^https?:\/\//.test(u)) return ctx.reply('Give a full link starting with http.');
      const r = await getText(`https://is.gd/create.php?format=simple&url=${encodeURIComponent(u)}`);
      return ctx.reply(r.startsWith('http') ? `🔗 ${r}` : 'Could not shorten that.');
    },
  },
  {
    name: 'remind', aliases: ['remindme'], category: 'tools', desc: 'Set a reminder', usage: 'remind 10m call mum',
    async run(ctx) {
      const ms = parseDuration(ctx.args[0] || '');
      const text = ctx.body.replace(ctx.args[0], '').trim();
      if (!ms || !text) return ctx.reply('e.g. ' + ctx.prefix + 'remind 10m call mum  (use s/m/h/d)');
      db.data.reminders.push({ jid: ctx.sender, text, at: Date.now() + ms, chat: ctx.chatId });
      db.save();
      return ctx.reply(`⏰ Okay, I'll remind you in ${ctx.args[0]}.`);
    },
  },
  {
    name: 'note', category: 'tools', desc: 'Save a quick note', usage: 'note buy airtime',
    async run(ctx) {
      if (!ctx.body) return ctx.reply('e.g. ' + ctx.prefix + 'note buy airtime');
      (db.data.notes[ctx.sender] = db.data.notes[ctx.sender] || []).push({ text: ctx.body, at: Date.now() });
      db.save();
      return ctx.reply('📝 Saved.');
    },
  },
  {
    name: 'notes', category: 'tools', desc: 'See your notes (notes clear to wipe)',
    async run(ctx) {
      if ((ctx.args[0] || '') === 'clear') { db.data.notes[ctx.sender] = []; db.save(); return ctx.reply('🧹 Notes cleared.'); }
      const list = db.data.notes[ctx.sender] || [];
      if (!list.length) return ctx.reply('No notes yet.');
      return ctx.reply('📒 *Your notes*\n' + list.map((n, i) => `${i + 1}. ${n.text}`).join('\n'));
    },
  },
  {
    name: 'password', aliases: ['pass', 'genpass'], category: 'tools', desc: 'Make a strong password', usage: 'password 16',
    async run(ctx) {
      const len = Math.min(64, Math.max(6, parseInt(ctx.args[0]) || 14));
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*?';
      let out = '';
      for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
      return ctx.reply('🔑 ' + out);
    },
  },
  {
    name: 'base64', aliases: ['b64'], category: 'tools', desc: 'Encode/decode base64', usage: 'base64 enc hello | base64 dec aGk=',
    async run(ctx) {
      const mode = (ctx.args[0] || '').toLowerCase();
      const rest = ctx.body.replace(ctx.args[0], '').trim();
      if (mode === 'enc') return ctx.reply(Buffer.from(rest).toString('base64'));
      if (mode === 'dec') return ctx.reply(Buffer.from(rest, 'base64').toString('utf8'));
      return ctx.reply(`${ctx.prefix}base64 enc <text>  or  ${ctx.prefix}base64 dec <code>`);
    },
  },
  {
    name: 'color', category: 'tools', desc: 'Info about a hex colour', usage: 'color #ff6600',
    async run(ctx) {
      const hex = (ctx.args[0] || '').replace('#', '');
      if (!/^[0-9a-f]{6}$/i.test(hex)) return ctx.reply('Give a hex like ' + ctx.prefix + 'color #ff6600');
      const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
      return ctx.reply(`🎨 #${hex.toUpperCase()}\nRGB: ${r}, ${g}, ${b}`);
    },
  },
  {
    name: 'ipinfo', aliases: ['ip', 'ipstalk', 'iplookup'], category: 'tools', desc: 'Look up an IP', usage: 'ipinfo 8.8.8.8',
    async run(ctx) {
      const ip = ctx.args[0];
      if (!ip) return ctx.reply('e.g. ' + ctx.prefix + 'ipinfo 8.8.8.8');
      let d;
      try {
        // ipwho.is: HTTPS on the free tier, unlike ip-api.com which is HTTP-only
        // on free and gets silently dropped on networks that block plain HTTP.
        d = await web.getJSON(`https://ipwho.is/${encodeURIComponent(ip)}`);
      } catch (e) {
        return ctx.reply('Could not reach the IP lookup service right now (' + e.message + '). Try again shortly.');
      }
      if (!d || !d.success) return ctx.reply(d && d.message ? `Could not look that up: ${d.message}` : 'Not found.');
      const isp = (d.connection && (d.connection.isp || d.connection.org)) || 'unknown';
      return ctx.reply(`🌍 ${ip}\n${d.city}, ${d.region}, ${d.country}\nISP: ${isp}`);
    },
  },
  {
    name: 'time', category: 'tools', desc: 'Current time',
    async run(ctx) { return ctx.reply('🕒 ' + new Date().toString()); },
  },
];
