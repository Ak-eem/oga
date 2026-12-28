// Builds the ctx object a command receives, for a Baileys message.
// Commands only ever touch these helpers and fields — never Baileys itself —
// so the same commands run unchanged on the adapter, the test console, etc.
const fs = require('fs');
const path = require('path');
const config = require('../../config');
const db = require('./db');
const wa = require('./wautil');
const store = require('./store');

async function buildCtx(bot, m, parsed) {
  const sock = bot.sock;
  const chatId = m.key.remoteJid;
  const isGroup = chatId.endsWith('@g.us');
  const fromMe = !!m.key.fromMe;

  const sender = fromMe ? (bot.me || wa.userJid(config.owner))
    : (isGroup ? (m.key.participant || m.participant) : chatId);
  const senderNum = wa.num(sender);
  const isOwner = senderNum === config.owner || senderNum === config.creator || fromMe
    || (db.setting('sudo') || []).includes(senderNum);

  let isAdmin = false;
  let groupMeta = null;
  if (isGroup) {
    try {
      groupMeta = await sock.groupMetadata(chatId);
      const meNum = wa.num(bot.me || '');
      const part = (groupMeta.participants || []).find((p) => wa.num(p.id) === senderNum);
      isAdmin = !!(part && (part.admin === 'admin' || part.admin === 'superadmin'));
      const mePart = (groupMeta.participants || []).find((p) => wa.num(p.id) === meNum);
      groupMeta._botIsAdmin = !!(mePart && (mePart.admin === 'admin' || mePart.admin === 'superadmin'));
    } catch { /* metadata fetch can fail transiently */ }
  }

  const mentions = wa.mentionsOf(m.message);

  const ctx = {
    bot, sock, client: sock, config, db,
    m, msg: m,
    command: parsed.command,
    args: parsed.args,
    body: parsed.body,
    text: parsed.body,
    prefix: parsed.prefix,
    isGroup,
    isOwner,
    isAdmin,
    chatId,
    groupMeta,
    sender,
    senderName: m.pushName || senderNum,
    mentions,

    async reply(text) { return bot.sendText(chatId, String(text), m); },
    async send(text) { return bot.sendText(chatId, String(text)); },
    async react(emoji) {
      try { await sock.sendMessage(chatId, { react: { text: emoji, key: m.key } }); } catch {}
    },
    async sendFile(filePath, opts = {}) {
      const buffer = fs.readFileSync(filePath);
      const mimetype = wa.mimeFromExt(filePath);
      const media = { buffer, mimetype, filename: path.basename(filePath) };
      return bot.sendMedia(chatId, media, opts, opts.quote ? m : null);
    },
    async sendSticker(filePath) {
      const buffer = fs.readFileSync(filePath);
      return bot.sendMedia(chatId, { buffer, mimetype: 'image/webp' }, { sendMediaAsSticker: true });
    },

    // Save media on this message, or on the message it replies to, to a temp file.
    async saveMedia() {
      let node = m.message, key = m.key;
      let mi = wa.mediaInfo(m.message);
      if (!mi) {
        const q = wa.quotedOf(m);
        if (q) { mi = wa.mediaInfo(q.inner); node = q.inner; key = q.key; }
      }
      if (!mi) return null;
      const buffer = await wa.downloadBuffer(sock, { key, message: node });
      if (!buffer) return null;
      const ext = (mi.mimetype.split('/')[1] || 'bin').split(';')[0].replace('jpeg', 'jpg');
      fs.mkdirSync(config.media.tmpDir, { recursive: true });
      const file = path.join(config.media.tmpDir, `in-${Date.now()}.${ext}`);
      fs.writeFileSync(file, buffer);
      return { file, mimetype: mi.mimetype };
    },

    // The replied-to message, shaped so owner commands (.vv, ban) keep working.
    async getQuoted() {
      const q = wa.quotedOf(m);
      if (!q) return null;
      const mi = wa.mediaInfo(q.inner);
      return {
        author: q.author,
        body: q.text,
        hasMedia: !!mi,
        mimetype: mi ? mi.mimetype : null,
        async downloadMedia() {
          if (!mi) return null;
          // View-once key is stripped from this quoted copy, so try the media we
          // saved the instant it arrived (keyed by the quoted message id) first.
          const qid = q.key && q.key.id;
          if (qid) {
            try {
              const rel = await store.fetchMedia(bot.id, bot, qid);
              if (rel) { const buf = fs.readFileSync(store.mediaPath(rel)); return { buffer: buf, mimetype: mi.mimetype, data: buf.toString('base64') }; }
            } catch {}
          }
          // Fallback: download the quoted copy directly (works if its key survived).
          const buffer = await wa.downloadBuffer(sock, { key: q.key, message: q.inner });
          if (!buffer) return null;
          return { buffer, mimetype: mi.mimetype, data: buffer.toString('base64') };
        },
      };
    },
    async quotedText() {
      const q = wa.quotedOf(m);
      return q ? q.text : '';
    },
  };

  return ctx;
}

module.exports = { buildCtx };
