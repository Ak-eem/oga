// Inject WhatsApp sticker-pack metadata (pack name + author) into a webp
// buffer, so stickers you make show your pack in WhatsApp's sticker info.
// Uses node-webpmux if present; otherwise returns the buffer untouched.
let webpmux = null;
try { webpmux = require('node-webpmux'); } catch { /* optional */ }

async function addExif(webpBuffer, pack = 'Oga', author = '') {
  if (!webpmux) return webpBuffer;
  const json = {
    'sticker-pack-id': 'oga-' + Date.now(),
    'sticker-pack-name': pack || 'Oga',
    'sticker-pack-publisher': author || '',
    emojis: [],
  };
  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const head = Buffer.from([
    0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57,
    0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
  ]);
  const exif = Buffer.concat([head, jsonBuf]);
  exif.writeUIntLE(jsonBuf.length, 14, 4);
  const img = new webpmux.Image();
  await img.load(webpBuffer);
  img.exif = exif;
  return await img.save(null);
}

module.exports = { addExif, available: () => !!webpmux };
