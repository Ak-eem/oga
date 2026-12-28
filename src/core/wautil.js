// Baileys message helpers. Keeps all the fiddly "where is the text / media /
// quoted message hiding in this message node" logic in one place, so ctx.js,
// router.js and index.js stay readable.
const baileys = require('@whiskeysockets/baileys');
const downloadMediaMessage = baileys.downloadMediaMessage;

// WhatsApp user jids end @s.whatsapp.net (Baileys) — group jids end @g.us.
const USER = '@s.whatsapp.net';

// Strip a jid down to the bare phone number.
function num(jid) { return (jid || '').split('@')[0].split(':')[0]; }

// Build a user jid from a bare number.
function userJid(n) { return `${String(n).replace(/\D/g, '')}${USER}`; }

// Unwrap the ephemeral / view-once / device wrappers WhatsApp nests content in,
// returning the innermost message node (imageMessage, conversation, etc.).
function unwrap(message) {
  let m = message;
  for (let i = 0; i < 5 && m; i++) {
    if (m.ephemeralMessage) { m = m.ephemeralMessage.message; continue; }
    if (m.viewOnceMessage) { m = m.viewOnceMessage.message; continue; }
    if (m.viewOnceMessageV2) { m = m.viewOnceMessageV2.message; continue; }
    if (m.viewOnceMessageV2Extension) { m = m.viewOnceMessageV2Extension.message; continue; }
    if (m.documentWithCaptionMessage) { m = m.documentWithCaptionMessage.message; continue; }
    break;
  }
  return m || {};
}

// The visible text of a message, wherever it lives.
function textOf(message) {
  const m = unwrap(message);
  return (
    m.conversation ||
    (m.extendedTextMessage && m.extendedTextMessage.text) ||
    (m.imageMessage && m.imageMessage.caption) ||
    (m.videoMessage && m.videoMessage.caption) ||
    (m.documentWithCaptionMessage && m.documentWithCaptionMessage.message &&
      m.documentWithCaptionMessage.message.documentMessage &&
      m.documentWithCaptionMessage.message.documentMessage.caption) ||
    (m.buttonsResponseMessage && m.buttonsResponseMessage.selectedButtonId) ||
    (m.listResponseMessage && m.listResponseMessage.singleSelectReply &&
      m.listResponseMessage.singleSelectReply.selectedRowId) ||
    ''
  );
}

// contextInfo (mentions, quoted) hangs off whichever sub-message exists.
function contextInfoOf(message) {
  const m = unwrap(message);
  for (const k of Object.keys(m)) {
    if (m[k] && typeof m[k] === 'object' && m[k].contextInfo) return m[k].contextInfo;
  }
  return null;
}

function mentionsOf(message) {
  const ci = contextInfoOf(message);
  return (ci && ci.mentionedJid) || [];
}

// True if this message is a view-once (any wrapper or the inline viewOnce flag).
// View-once media must be grabbed the instant it arrives — the key is stripped
// from the quoted copy, and the CDN copy can be single-use.
function isViewOnce(message) {
  if (!message) return false;
  if (message.viewOnceMessage || message.viewOnceMessageV2 || message.viewOnceMessageV2Extension) return true;
  const m = unwrap(message);
  return !!(m.imageMessage && m.imageMessage.viewOnce) ||
    !!(m.videoMessage && m.videoMessage.viewOnce) ||
    !!(m.audioMessage && m.audioMessage.viewOnce);
}

// Which media kind + mimetype a (already-unwrapped) node holds, if any.
function mediaInfo(message) {
  const m = unwrap(message);
  if (m.imageMessage) return { kind: 'image', mimetype: m.imageMessage.mimetype || 'image/jpeg', node: m };
  if (m.videoMessage) return { kind: 'video', mimetype: m.videoMessage.mimetype || 'video/mp4', node: m };
  if (m.audioMessage) return { kind: 'audio', mimetype: m.audioMessage.mimetype || 'audio/ogg', node: m };
  if (m.stickerMessage) return { kind: 'sticker', mimetype: 'image/webp', node: m };
  if (m.documentMessage) return { kind: 'document', mimetype: m.documentMessage.mimetype || 'application/octet-stream', node: m };
  return null;
}

// The quoted (replied-to) message as a standalone { key, message } object we can
// download from, plus its text — or null when nothing was quoted.
function quotedOf(m) {
  const ci = contextInfoOf(m.message);
  if (!ci || !ci.quotedMessage) return null;
  const inner = unwrap(ci.quotedMessage);
  return {
    key: {
      remoteJid: m.key.remoteJid,
      id: ci.stanzaId,
      participant: ci.participant,
      fromMe: ci.participant ? num(ci.participant) === num(m.senderJidSelf || '') : false,
    },
    message: ci.quotedMessage,
    inner,
    author: ci.participant || null,
    text: textOf(ci.quotedMessage),
  };
}

// Download the media on a { key, message } object to a Buffer (or null).
//
// WhatsApp deletes media from its servers after a couple of weeks and then
// answers 403. Baileys only asks the phone to re-upload on 404/410, so a 403
// just fails — which is why old photos and voice notes looked unrecoverable.
// We send the media-retry request ourselves and try the download again: the
// phone re-uploads the file from its own storage and we get a fresh URL.
let lastError = null;

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(label + ' timed out')), ms); }),
  ]);
}

async function downloadBuffer(sock, msgLike, timeoutMs = 25000) {
  const once = () => withTimeout(
    downloadMediaMessage(msgLike, 'buffer', {}, { logger: sock && sock.logger }),
    timeoutMs, 'download',
  );
  const toBuf = (b) => (Buffer.isBuffer(b) ? b : Buffer.from(b));

  try {
    lastError = null;
    return toBuf(await once());
  } catch (first) {
    if (!sock || typeof sock.updateMediaMessage !== 'function') {
      lastError = first.message; return null;
    }
    try {
      // Asks the phone to put the file back on WhatsApp's servers. Nothing is
      // re-sent to anyone; updateMediaMessage rewrites the URL in place.
      await withTimeout(sock.updateMediaMessage(msgLike), timeoutMs, 'phone re-upload');
      lastError = null;
      return toBuf(await once());
    } catch (second) {
      lastError = second.message || first.message;
      return null;
    }
  }
}

function lastMediaError() { return lastError; }

// Guess a mimetype from a file extension (for files we send).
function mimeFromExt(file) {
  const ext = (file.split('.').pop() || '').toLowerCase();
  return ({
    mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav',
    mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
    pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain',
  })[ext] || 'application/octet-stream';
}

module.exports = {
  USER, num, userJid, unwrap, textOf, contextInfoOf, mentionsOf,
  mediaInfo, quotedOf, downloadBuffer, mimeFromExt, lastMediaError, isViewOnce,
};
