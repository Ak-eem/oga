/**
 * View-once reveal, ported from KnightBot (the implementation proven to work on
 * Baileys v7). Shared by .vv and .vv2.
 *
 * WhatsApp only sends view-once media to an Android identity (bot.js switches to
 * Browsers.android once creds exist); a web/desktop identity gets an
 * <unavailable type="view_once"/> stub with no media key. The arrival cache holds
 * the media we grabbed the instant it landed; the reply's quoted copy is the fallback.
 */

const { downloadContentFromMessage } = require('@whiskeysockets/baileys');

const NO_KEY_TEXT =
  "❌ WhatsApp didn't send this view-once's media with your reply, so it can't be opened. " +
  "This isn't about how old it is.\n" +
  'Reply with .vv from the phone app (not WhatsApp Web/Desktop), ideally before opening it.';

/** { actualMsg, mtype } for a quoted view-once, or nulls */
function unwrapViewOnce(m) {
  const inner = m.viewOnceMessageV2Extension?.message || m.viewOnceMessageV2?.message || m.viewOnceMessage?.message;
  if (inner) return { actualMsg: inner, mtype: Object.keys(inner).find((k) => /^(image|video|audio)Message$/.test(k)) || null };
  for (const mtype of ['imageMessage', 'videoMessage', 'audioMessage']) {
    if (m[mtype]?.viewOnce) return { actualMsg: { [mtype]: m[mtype] }, mtype };
  }
  return { actualMsg: null, mtype: null };
}

const hasMediaKey = (media) => !!media?.mediaKey?.length;

/** One line to tell why: which client sent the reply / the view-once (ids starting 3EB0 = WhatsApp Web/Desktop or a bot) */
function logNoKey(cmd, msg, ctx, media) {
  const fields = Object.keys(media || {})
    .filter((k) => media[k] != null && !(Array.isArray(media[k]) && !media[k].length))
    .join(',');
  console.log(
    `[${cmd}] no media key · reply id ${String(msg.key?.id).slice(0, 6)} · view-once id ${String(ctx?.stanzaId).slice(0, 6)} · fields: ${fields}`
  );
}

// Arrival cache: if WhatsApp delivers the view-once with its key, download it then (message id -> media).
// In-memory, lost on restart and capped (videos are big); move to disk if .vv needs older ones.
const cache = new Map();
const CACHE_LIMIT = 50;

// 3 tries: the media CDN (mmg.whatsapp.net) sometimes times out on connect
async function download(media, mtype, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const stream = await downloadContentFromMessage(media, mtype.replace('Message', ''));
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      return Buffer.concat(chunks);
    } catch (err) {
      if (i >= tries) throw err;
      console.log(`[vv] download try ${i} failed (${err.cause?.code || err.message}), retrying`);
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}

/** Call for every incoming message; never throws */
async function cacheViewOnce(msg, downloader = download) {
  try {
    let m = msg?.message;
    if (!m || !msg.key?.id) return;
    m = m.ephemeralMessage?.message || m.documentWithCaptionMessage?.message || m;
    const { actualMsg, mtype } = unwrapViewOnce(m);
    const media = actualMsg?.[mtype];
    if (!media || !hasMediaKey(media)) return;
    const buffer = await downloader(media, mtype);
    cache.set(msg.key.id, { buffer, mtype, caption: media.caption || '' });
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  } catch (err) {
    console.log('[vv] arrival cache failed:', err.message);
  }
}

/** { buffer, mtype, caption } for the quoted view-once: arrival cache first, then the reply's copy; null if no key */
async function getViewOnceMedia(ctx, actualMsg, mtype) {
  const hit = cache.get(ctx?.stanzaId);
  if (hit) return hit;
  const media = actualMsg?.[mtype];
  if (!hasMediaKey(media)) return null;
  return { buffer: await download(media, mtype), mtype, caption: media.caption || '' };
}

/** Arrival-cached view-once by message id, or undefined */
const getCachedViewOnce = (id) => cache.get(id);

/** The quoted message's contextInfo (where stanzaId + quotedMessage live) */
function getQuotedContext(message) {
  const m = message.message;
  return m?.extendedTextMessage?.contextInfo
    || m?.imageMessage?.contextInfo
    || m?.videoMessage?.contextInfo
    || m?.buttonsResponseMessage?.contextInfo
    || m?.listResponseMessage?.contextInfo;
}

function isViewOnce(q) {
  return !!(q.viewOnceMessageV2 || q.viewOnceMessageV2Extension || q.viewOnceMessage || q.viewOnce
    || q.imageMessage?.viewOnce || q.videoMessage?.viewOnce || q.audioMessage?.viewOnce);
}

/** Baileys send payload for the revealed media */
function toPayload({ buffer, mtype, caption }) {
  if (/video/.test(mtype)) return { video: buffer, caption, mimetype: 'video/mp4' };
  if (/image/.test(mtype)) return { image: buffer, caption, mimetype: 'image/jpeg' };
  return { audio: buffer, ptt: true, mimetype: 'audio/ogg; codecs=opus' };
}

/**
 * Shared by .vv and .vv2: resolve the quoted view-once's media.
 * Returns { buffer, mtype, caption } on success, or sends the right error and returns null.
 * `sendText(text)` must send a plain reply in the chat.
 */
async function resolveViewOnce(message, cmd, sendText) {
  const fail = (text) => Promise.resolve(sendText(text)).then(() => null);
  const ctx = getQuotedContext(message);
  if (!ctx?.quotedMessage || !ctx?.stanzaId) {
    return fail(cmd === 'vv2'
      ? '🗑️ Reply to a *view-once* message.\nIt will be sent to your DM.'
      : '🗑️ Reply to a *view-once* message to reveal it.');
  }
  if (!isViewOnce(ctx.quotedMessage)) return fail('❌ This is not a view-once message!');

  const { actualMsg, mtype } = unwrapViewOnce(ctx.quotedMessage);
  const got = await getViewOnceMedia(ctx, actualMsg, mtype);
  if (!got && !mtype) return fail('❌ Unsupported view-once message type.');
  if (!got) {
    logNoKey(cmd, message, ctx, actualMsg[mtype]);
    return fail(NO_KEY_TEXT.replace('.vv', '.' + cmd));
  }
  return got;
}

module.exports = {
  unwrapViewOnce, hasMediaKey, logNoKey, NO_KEY_TEXT,
  cacheViewOnce, getViewOnceMedia, getCachedViewOnce,
  getQuotedContext, isViewOnce, toPayload, resolveViewOnce,
  _cache: cache,
};
