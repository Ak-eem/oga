// Set the pack name / author that shows on stickers Oga makes.
// Stored globally; applied when any sticker is sent (see core/bot.js + exif.js).
const db = require('../../core/db');
const exif = require('../../core/exif');

module.exports = {
  name: 'stickerpack', aliases: ['setpack', 'packname'], category: 'sticker',
  desc: 'Set the pack name/author shown on stickers you make', usage: 'stickerpack Pack Name | Author   (or: stickerpack off)',
  async run(ctx) {
    const a = (ctx.args[0] || '').toLowerCase();
    if (a === 'off') { db.setting('stickerpack', { on: false }); db.save(); return ctx.reply('Sticker-pack metadata OFF — stickers go out plain.'); }
    if (!ctx.body) {
      const p = db.setting('stickerpack');
      const note = exif.available() ? '' : '\n\n⚠️ (node-webpmux not installed, so this currently has no effect — run: npm i node-webpmux)';
      return ctx.reply(p && p.on
        ? `📦 Pack: *${p.name}*\n✍️ Author: *${p.author || '—'}*\n\nChange: ${ctx.prefix}stickerpack Name | Author\nTurn off: ${ctx.prefix}stickerpack off${note}`
        : `No sticker pack set.\n${ctx.prefix}stickerpack MyPack | MyName${note}`);
    }
    const [name, author] = ctx.body.split('|').map((s) => s.trim());
    db.setting('stickerpack', { on: true, name: name || 'Oga', author: author || '' }); db.save();
    return ctx.reply(`✅ New stickers will show:\n📦 *${name || 'Oga'}*${author ? `\n✍️ ${author}` : ''}`);
  },
};
