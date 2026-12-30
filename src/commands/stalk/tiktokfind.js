// .tiktokfind — find likely TikTok profiles for a display name by trying
// handle variants against the Cloudflare Worker (override with TT_WORKER_BASE).
const web = require('../../core/web');

const DEFAULT_BASE = 'https://proud-union-6a16.akeemganikale10.workers.dev';
const MAX_CALLS = 8;   // total Worker requests per command
const MAX_RESULTS = 5; // confirmed profiles to show

const fmtCount = (n) => {
  if (n === null || n === undefined || n === '') return 'n/a';
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
};

// TikTok handles cannot contain spaces, so "chioma naledi" is likely a display
// name whose handle is @chiomanaledi. Try the query as typed, spaces removed,
// spaces -> "_", and lowercase forms. Extra variants (official/real/1/2) are
// only tried when none of the basic ones confirm.
function buildCandidates(query) {
  const q = String(query || '').trim().replace(/^@+/, '').trim();
  if (!q) return { primary: [], extra: [] };
  const nospace = q.replace(/\s+/g, '');
  const under = q.replace(/\s+/g, '_');
  const uniq = (arr) => [...new Set(arr.filter(Boolean))];
  const primary = uniq([q, nospace, under, q.toLowerCase(), nospace.toLowerCase(), under.toLowerCase()]);
  const extra = nospace
    ? uniq([`${nospace}official`, `${nospace}real`, `${nospace}1`, `${nospace}2`].map((s) => s.toLowerCase()))
    : [];
  return { primary: primary.slice(0, MAX_CALLS), extra };
}

module.exports = [
  {
    name: 'tiktokfind', aliases: ['ttfind'], category: 'stalk',
    desc: 'Find TikTok profiles for a name (tries handle variants)',
    usage: 'tiktokfind <name>',
    async run(ctx) {
      const query = String(ctx.body !== undefined ? ctx.body : (ctx.args || []).join(' ')).trim();
      const clean = query.replace(/^@+/, '').trim();
      if (!clean) return ctx.reply(`Give a name to look up:\n${ctx.prefix || '.'}tiktokfind chioma naledi`);
      await ctx.react('🔎');
      const baseUrl = (process.env.TT_WORKER_BASE || DEFAULT_BASE).replace(/\/+$/, '');
      const { primary, extra } = buildCandidates(clean);
      const confirmed = [];
      const seen = new Set();
      let calls = 0;
      let hadResponse = false;
      let lastError = '';

      const tryBatch = async (list) => {
        for (const c of list) {
          if (calls >= MAX_CALLS || confirmed.length >= MAX_RESULTS) break;
          if (seen.has(c)) continue;
          seen.add(c);
          calls++;
          try {
            const j = await web.getJSON(`${baseUrl}/?handle=${encodeURIComponent(c)}`, { timeout: 8000 });
            hadResponse = true;
            if (j && j.ok === true) {
              const h = String(j.handle || c).replace(/^@+/, '').trim();
              if (h && !confirmed.some((x) => x.handle.toLowerCase() === h.toLowerCase())) {
                confirmed.push({ handle: h, nickname: j.nickname || '', followers: j.followers });
              }
            }
          } catch (e) {
            lastError = e && e.message ? e.message : String(e);
            console.error('[tiktokfind]', c, lastError);
          }
        }
      };

      await tryBatch(primary);
      if (!confirmed.length) await tryBatch(extra);

      if (!confirmed.length) {
        await ctx.react('❌');
        if (!hadResponse) return ctx.reply(`TikTok lookup failed — ${lastError || 'the worker did not respond'}. Try again shortly.`);
        return ctx.reply(`No TikTok handle matched "${clean}" (tried ${calls} name variant${calls === 1 ? '' : 's'}). Once you know the exact username, try .tiktokstalk @username.`);
      }

      const prefix = ctx.prefix || '.';
      const lines = confirmed.slice(0, MAX_RESULTS).map(
        (p) => `@${p.handle} — ${p.nickname || '—'} — ${fmtCount(p.followers)} followers`
      );
      lines.push(`Use ${prefix}tiktokstalk @handle for the full profile`);
      await ctx.reply(lines.join('\n'));
      await ctx.react('✅');
    },
  },
];
