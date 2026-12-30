// .tiktokfind — list likely TikTok profiles for a name, best match first.
const tiktok = require('../../core/tiktok');

const MAX_RESULTS = 5;

const fmtCount = (n) => {
  if (n === null || n === undefined || n === '') return 'n/a';
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
};

module.exports = [
  {
    name: 'tiktokfind', aliases: ['ttfind'], category: 'stalk',
    desc: 'Find TikTok profiles for a name (tries likely handles)',
    usage: 'tiktokfind <name>',
    async run(ctx) {
      const name = String(ctx.body || '').trim().replace(/^@+/, '').trim();
      if (!name) return ctx.reply(`Give a name to look up:\n${ctx.prefix}tiktokfind chioma naledi`);
      await ctx.react('🔎');
      const { matches, failed } = await tiktok.findProfiles(name);
      if (!matches.length) {
        await ctx.react('❌');
        return ctx.reply(failed
          ? 'TikTok is not answering right now. Try again shortly.'
          : `No TikTok profile found for "${name}". If you know the exact username, try ${ctx.prefix}tiktokstalk username.`);
      }
      const lines = matches.slice(0, MAX_RESULTS).map(
        (p) => `@${p.unique_id}${p.verified ? ' ✔️' : ''} — ${p.nickname || '—'} — ${fmtCount(p.follower_count)} followers`
      );
      lines.push(`Use ${ctx.prefix}tiktokstalk @handle for the full profile`);
      await ctx.reply(lines.join('\n'));
      await ctx.react('✅');
    },
  },
];
