// Temporary helper: writes src/commands/tools/loop.js (deleted from main after merge).
const fs = require('fs');
const path = require('path');

const content = String.raw`// Repeat a message several times (owner-only, capped to avoid spam flags).
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = [
  {
    name: 'loop',
    category: 'tools',
    ownerOnly: true,
    desc: 'Send a message several times',
    usage: 'loop <count> <text>',
    async run(ctx) {
      const raw = String(ctx.body || '').trim();
      const match = raw.match(/^(-?\d+)\s+([\s\S]+)$/);
      if (!match) return ctx.reply('Usage: ' + ctx.prefix + 'loop <1-10> <text>');
      const count = Number(match[1]);
      const text = match[2].trim();
      if (!Number.isInteger(count) || count < 1) return ctx.reply('Count must be at least 1.');
      if (count > 10) return ctx.reply('Count too high — max is 10.');
      await ctx.react('⏳');
      for (let i = 0; i < count; i++) {
        await ctx.send(text);
        if (i < count - 1) await sleep(700);
      }
      await ctx.react('✅');
      return ctx.reply('Sent ' + count + ' times ✅');
    },
  },
];
`;

const target = path.join('src', 'commands', 'tools', 'loop.js');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, content, 'utf8');
console.log('Wrote ' + target + ' (' + content.length + ' bytes)');
