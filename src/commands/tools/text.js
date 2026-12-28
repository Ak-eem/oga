// Local text styling + WhatsApp profile-picture fetch.
const web = require('../../core/web');

// Map A-Z / a-z / 0-9 onto a Unicode font block by base code point.
function mapFont(text, { U, L, D }) {
  return [...text].map((ch) => {
    const c = ch.codePointAt(0);
    if (U && c >= 65 && c <= 90) return String.fromCodePoint(U + (c - 65));
    if (L && c >= 97 && c <= 122) return String.fromCodePoint(L + (c - 97));
    if (D && c >= 48 && c <= 57) return String.fromCodePoint(D + (c - 48));
    return ch;
  }).join('');
}
const SMALL = { a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ꜰ', g: 'ɢ', h: 'ʜ', i: 'ɪ', j: 'ᴊ', k: 'ᴋ', l: 'ʟ', m: 'ᴍ', n: 'ɴ', o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ', s: 's', t: 'ᴛ', u: 'ᴜ', v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ' };

const STYLES = [
  ['Bold', (t) => mapFont(t, { U: 0x1D400, L: 0x1D41A, D: 0x1D7CE })],
  ['Italic', (t) => mapFont(t, { U: 0x1D434, L: 0x1D44E })],
  ['Bold Italic', (t) => mapFont(t, { U: 0x1D468, L: 0x1D482 })],
  ['Monospace', (t) => mapFont(t, { U: 0x1D670, L: 0x1D68A, D: 0x1D7F6 })],
  ['Script', (t) => mapFont(t, { U: 0x1D4D0, L: 0x1D4EA })],
  ['Sans Bold', (t) => mapFont(t, { U: 0x1D5D4, L: 0x1D5EE, D: 0x1D7EC })],
  ['Fullwidth', (t) => mapFont(t, { U: 0xFF21, L: 0xFF41, D: 0xFF10 })],
  ['Bubble', (t) => mapFont(t, { U: 0x24B6, L: 0x24D0 })],
  ['Small Caps', (t) => t.toLowerCase().split('').map((c) => SMALL[c] || c).join('')],
  ['Strike', (t) => t.split('').map((c) => c + '\u0336').join('')],
];

module.exports = [
  {
    name: 'fancy', aliases: ['font', 'stylish'], category: 'tools',
    desc: 'Rewrite your text in fancy fonts',
    usage: 'fancy <text>',
    async run(ctx) {
      const text = (ctx.body || '').trim();
      if (!text) return ctx.reply(`Give me some text:\n${ctx.prefix}fancy Oga Bot`);
      const t = text.slice(0, 60);
      const out = STYLES.map(([name, fn]) => `*${name}:* ${fn(t)}`).join('\n');
      return ctx.reply(`✨ *Fancy fonts*\n\n${out}`);
    },
  },
  {
    name: 'getpp', aliases: ['pp', 'profilepic'], category: 'tools',
    desc: "Get a user's WhatsApp profile picture",
    usage: 'getpp @user  (or reply to someone)',
    async run(ctx) {
      let jid = ctx.mentions[0];
      if (!jid) { try { const q = await ctx.getQuoted(); if (q && q.author) jid = q.author; } catch {} }
      if (!jid) jid = ctx.sender;
      await ctx.react('🖼️');
      let url = null;
      try { url = await ctx.sock.profilePictureUrl(jid, 'image'); } catch {}
      if (!url) { await ctx.react('❌'); return ctx.reply('No profile picture (it may be private or not set).'); }
      try {
        const buf = await web.getBuffer(url);
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: `🖼️ Profile picture of @${String(jid).split('@')[0]}`, mentions: [jid] });
        await ctx.react('✅');
      } catch {
        await ctx.react('❌');
        return ctx.reply('Could not download that picture.');
      }
    },
  },
];
