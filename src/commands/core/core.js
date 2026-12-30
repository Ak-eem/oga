const config = require('../../../config');
const db = require('../../core/db');

const START = Date.now();
function uptime() {
  let s = Math.floor((Date.now() - START) / 1000);
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60); s %= 60;
  return [d && `${d}d`, h && `${h}h`, m && `${m}m`, `${s}s`].filter(Boolean).join(' ');
}

const CATEGORY_TITLES = {
  core: '⚙️ Core', owner: '👑 Owner', downloads: '📥 Downloads', sticker: '🎨 Stickers & Media',
  group: '🛡️ Group Admin', games: '🎮 Games', level: '💰 Levels & Money', tools: '🧰 Tools',
  fun: '🎉 Fun', stalk: '🔎 Stalk',
};

function greetWord() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 21) return 'Good evening';
  return 'Good night';
}

module.exports = [
  {
    name: 'menu', aliases: ['help', 'list', 'commands'], category: 'core',
    desc: 'Show all commands',
    async run(ctx) {
      const p = ctx.prefix;
      const arg = (ctx.args[0] || '').toLowerCase();
      const reg = ctx.bot.registry;

      // .menu <command> -> details for one command
      const one = reg.commands.get(arg) || (reg.aliases.has(arg) && reg.commands.get(reg.aliases.get(arg)));
      if (arg && one) {
        let t = `╭─〔 *${p}${one.name}* 〕\n┃ ${one.desc || ''}`;
        if (one.usage) t += `\n┃\n┃ 📌 Usage: *${p}${one.usage}*`;
        if (one.aliases && one.aliases.length) t += `\n┃ 🔁 Also: ${one.aliases.map((a) => p + a).join(', ')}`;
        const tags = [one.ownerOnly && 'owner only', one.adminOnly && 'admins', one.groupOnly && 'groups only'].filter(Boolean);
        if (tags.length) t += `\n┃ 🔒 ${tags.join(', ')}`;
        t += `\n╰───────────⬣`;
        return ctx.reply(t);
      }

      const order = ['core', 'tools', 'fun', 'stalk', 'sticker', 'downloads', 'games', 'level', 'group', 'owner'];
      const cats = Object.keys(reg.byCategory).sort((a, b) => order.indexOf(a) - order.indexOf(b));
      const who = ctx.senderName ? ctx.senderName.split(' ')[0] : 'there';

      let out =
        `╭━━━〔 *${config.name.toUpperCase()}* 〕━━━⬣\n` +
        `┃ ${greetWord()}, *${who}* 👋\n` +
        `┃ _${config.tagline}_\n` +
        `┃\n` +
        `┃ 📦 Commands : *${[...reg.commands.values()].filter((c) => !c.hidden).length}*\n` +
        `┃ ⏱️ Uptime   : *${uptime()}*\n` +
        `┃ 🔑 Prefix   : *${p}*\n` +
        `╰━━━━━━━━━━━━━━━⬣\n`;

      for (const cat of cats) {
        const cmds = reg.byCategory[cat].filter((c) => !c.hidden).slice().sort((a, b) => a.name.localeCompare(b.name));
        out += `\n╭─〔 *${CATEGORY_TITLES[cat] || cat}* 〕─ _(${cmds.length})_\n`;
        out += cmds.map((c) => `┃ ◍ ${p}${c.name}`).join('\n');
        out += `\n╰───────────────⬣\n`;
      }
      out += `\n💡 _Type_ *${p}help <command>* _for details, e.g._ *${p}help tiktokstalk*`;
      return ctx.reply(out);
    },
  },
  {
    name: 'ping', category: 'core', desc: 'Check if the bot is awake',
    async run(ctx) {
      const t = Date.now();
      await ctx.reply('Pinging...');
      const ms = Date.now() - t;
      const { antibanMinDelayMs: min, antibanMaxDelayMs: max } = config.send;
      return ctx.reply(
        `🏓 Pong! ${ms}ms\n` +
        `_(~${min}-${max}ms of that is deliberate anti-ban pacing, not the bot being slow — see config.js \`send\`)_`
      );
    },
  },
  {
    name: 'alive', category: 'core', desc: 'Bot status',
    async run(ctx) {
      return ctx.reply(
        `╭─〔 *${config.name} is ALIVE* 〕\n` +
        `┃ ✅ Status : online\n` +
        `┃ ⏱️ Uptime : ${uptime()}\n` +
        `┃ 📦 Commands : ${ctx.bot.registry.commands.size}\n` +
        `┃ 🔑 Prefix : ${ctx.prefix}\n` +
        `╰───────────⬣\n_${config.tagline}_`);
    },
  },
  {
    name: 'uptime', category: 'core', desc: 'How long the bot has been running',
    async run(ctx) { return ctx.reply(`⏱️ Up for ${uptime()}`); },
  },
  {
    name: 'owner', category: 'core', desc: 'Who owns this bot',
    async run(ctx) { return ctx.reply(`👑 Owner: wa.me/${config.owner}`); },
  },
  {
    name: 'stats', category: 'core', desc: 'Bot numbers',
    async run(ctx) {
      const users = Object.keys(db.data.users).length;
      const groups = Object.values(db.data.groups).filter((g) => g.enabled).length;
      return ctx.reply(`📊 *${config.name}*\nCommands: ${ctx.bot.registry.commands.size}\nKnown users: ${users}\nActive groups: ${groups}\nUptime: ${uptime()}`);
    },
  },
];
