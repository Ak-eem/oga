// Persistent per-account chat + message store that powers the WhatsApp-style
// replica UI. Baileys keeps no history of its own, so we keep our own:
//   - chats:    jid -> { jid, name, group, lastText, ts, unread }
//   - messages: jid -> [ { id, fromMe, author, kind, text, mimetype, fileName,
//                          media (relative path|null), downloadable, ts } ]
// Text is persisted to data/chats/<accountId>.json; images/stickers are saved
// as files under media/store/<accountId>/ and referenced by path. Big media
// (video/audio/docs) is kept "downloadable" and fetched on demand this session.
const fs = require('fs');
const path = require('path');
const wa = require('./wautil');
const baileys = require('@whiskeysockets/baileys');
const proto = baileys.proto || (baileys.default && baileys.default.proto);

// WhatsApp media isn't stored in the message — it's downloaded on demand using
// the message node (url + mediaKey). Those nodes used to live only in memory,
// so after any restart nothing could be fetched (blank stickers, dead voice
// notes). We now persist each media node as a compact protobuf blob (~80
// bytes), so media stays downloadable for the life of the chat.
function encodeNode(message) {
  try { return Buffer.from(proto.Message.encode(message).finish()).toString('base64'); }
  catch {
    try { return Buffer.from(proto.Message.encode(proto.Message.fromObject(message)).finish()).toString('base64'); }
    catch { return null; }
  }
}
function decodeNode(b64) {
  try { return proto.Message.decode(Buffer.from(b64, 'base64')); } catch { return null; }
}
const NODE_CAP = 20000; // plenty for years of chats, still small on disk

const DATA_DIR = path.join(__dirname, '..', '..', 'data', 'chats');
const MEDIA_DIR = path.join(__dirname, '..', '..', 'media', 'store');
const MSG_CAP = 1500; // messages kept per chat (room for scroll-up history loads)

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(MEDIA_DIR, { recursive: true });

// accountId -> { chats:Map, messages:Map, avatars:Map, nodes:Map(msgId->{key,message}) }
const mem = new Map();

function acc(id) {
  if (!mem.has(id)) {
    mem.set(id, { chats: new Map(), messages: new Map(), avatars: new Map(), nodes: new Map(), contacts: new Map(), nodeb: new Map(), lidmap: new Map() });
    load(id);
  }
  return mem.get(id);
}

function file(id) { return path.join(DATA_DIR, `${id}.json`); }

function load(id) {
  try {
    const f = file(id);
    if (!fs.existsSync(f)) return;
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    const a = mem.get(id);
    for (const [jid, c] of Object.entries(data.chats || {})) a.chats.set(jid, c);
    for (const [jid, n] of Object.entries(data.contacts || {})) a.contacts.set(jid, n);
    for (const [jid, arr] of Object.entries(data.messages || {})) a.messages.set(jid, arr);
    for (const [mid, n] of Object.entries(data.nodes || {})) a.nodeb.set(mid, n);
    for (const [lid, pn] of Object.entries(data.lidmap || {})) a.lidmap.set(lid, pn);

    // Self-heal rows whose time/preview were dragged backwards by a late
    // history-sync batch (fixed at write time now, but old data needs repair).
    let healed = 0;
    for (const [jid, c] of a.chats) {
      const arr = a.messages.get(jid);
      if (!arr || !arr.length) continue;
      let newest = arr[0];
      for (const m of arr) if (m.ts > newest.ts) newest = m;
      if (c.ts !== newest.ts) {
        c.ts = newest.ts;
        c.lastText = (newest.text || `[${newest.kind}]`).slice(0, 80);
        healed++;
      }
    }
    if (healed) { console.log(`[store] ${id}: re-sorted ${healed} chat row(s) to their newest message`); save(id); }
  } catch (e) { console.error('[store] load', id, e.message); }
}

const saveTimers = {};
function save(id) {
  clearTimeout(saveTimers[id]);
  saveTimers[id] = setTimeout(() => {
    try {
      const a = mem.get(id); if (!a) return;
      const out = { chats: Object.fromEntries(a.chats), messages: Object.fromEntries(a.messages), contacts: Object.fromEntries(a.contacts), nodes: Object.fromEntries(a.nodeb), lidmap: Object.fromEntries(a.lidmap) };
      fs.writeFileSync(file(id), JSON.stringify(out));
    } catch (e) { console.error('[store] save', id, e.message); }
  }, 600);
}

function kindOf(mi) {
  return mi ? mi.kind : 'text';
}

// Keep what we need to re-download this message's media later (survives restarts).
function rememberNode(id, msgId, key, message) {
  const a = acc(id);
  a.nodes.set(msgId, { key, message }); // fast path for this session
  const m = encodeNode(message);
  if (!m) return;
  a.nodeb.set(msgId, {
    k: { remoteJid: key.remoteJid, id: key.id, fromMe: !!key.fromMe, participant: key.participant || undefined },
    m,
  });
  if (a.nodeb.size > NODE_CAP) {
    const drop = a.nodeb.size - NODE_CAP;
    let i = 0;
    for (const k of a.nodeb.keys()) { if (i++ >= drop) break; a.nodeb.delete(k); }
  }
}

// A message is worth showing only if it has text or media. Protocol / system
// messages (receipts, key updates, revokes, reactions) have neither and would
// otherwise render as blank bubbles.
function renderable(rec, mi) {
  return !!mi || !!(rec.text && rec.text.trim());
}

// Turn a Baileys message into a stored record (no download here).
function toRecord(m) {
  const mi = wa.mediaInfo(m.message);
  const text = wa.textOf(m.message);
  const inner = wa.unwrap(m.message);
  let fileName = null;
  if (inner.documentMessage) fileName = inner.documentMessage.fileName || 'file';
  return {
    id: m.key.id,
    fromMe: !!m.key.fromMe,
    author: m.key.participant || null,
    kind: kindOf(mi),
    text: text || '',
    mimetype: mi ? mi.mimetype : null,
    fileName,
    media: null,                 // filled when an image/sticker is downloaded
    downloadable: !!mi && !/^image\/|sticker/.test(mi ? mi.mimetype : ''),
    ts: (m.messageTimestamp ? Number(m.messageTimestamp) * 1000 : Date.now()),
  };
}

function pushMessage(id, jid, rec, meta = {}) {
  const a = acc(id);
  if (!a.messages.has(jid)) a.messages.set(jid, []);
  const arr = a.messages.get(jid);
  if (arr.some((x) => x.id === rec.id)) return arr.find((x) => x.id === rec.id); // dedupe
  arr.push(rec);
  arr.sort((x, y) => x.ts - y.ts);
  if (arr.length > MSG_CAP) arr.splice(0, arr.length - MSG_CAP);

  const prev = a.chats.get(jid) || { unread: 0 };
  // Only the NEWEST message may set the row's time + preview. History sync
  // delivers older messages after newer live ones, so without this guard a
  // chat's timestamp walks backwards and it sorts into the wrong place.
  const isNewest = !prev.ts || rec.ts >= prev.ts;
  a.chats.set(jid, {
    jid,
    name: meta.name || prev.name || (jid.endsWith('@g.us') ? wa.num(jid) : wa.num(jid)),
    group: jid.endsWith('@g.us'),
    lastText: isNewest ? (rec.text || `[${rec.kind}]`).slice(0, 80) : (prev.lastText || ''),
    ts: isNewest ? rec.ts : prev.ts,
    unread: rec.fromMe ? 0 : (prev.unread || 0) + (meta.history ? 0 : 1),
  });
  save(id);
  return rec;
}

// --- public API ---

// Record a LIVE message (and eagerly fetch small images/stickers).
async function ingestLive(id, bot, m) {
  const jid = m.key.remoteJid;
  if (!jid || jid === 'status@broadcast') return;
  const rec = toRecord(m);
  const mi = wa.mediaInfo(m.message);
  if (!renderable(rec, mi)) return; // skip protocol / empty messages
  const name = jid.endsWith('@g.us') ? undefined : (m.pushName || undefined);
  pushMessage(id, jid, rec, { name });

  const a = acc(id);
  // Grab the real number WhatsApp attaches to live stanzas (DM: senderPn,
  // group member: participantPn) so hidden-number chats fill in over time.
  if (jid.endsWith("@lid") && m.key.senderPn) rememberPn(id, jid, m.key.senderPn);
  if (m.key.participant && String(m.key.participant).endsWith("@lid") && m.key.participantPn) rememberPn(id, m.key.participant, m.key.participantPn);
  if (mi) rememberNode(id, rec.id, m.key, wa.unwrap(m.message));

  // Eager-download small media so it's there instantly and KEEPS working:
  // images/stickers, plus voice notes (WhatsApp deletes media from its servers
  // after a couple of weeks, so a VN we never fetched becomes unplayable).
  const node = mi && mi.node && (mi.node.audioMessage || {});
  const smallAudio = mi && /^audio\//.test(mi.mimetype) &&
    (node.ptt === true || Number(node.fileLength || 0) < 8 * 1024 * 1024);
  // View-once: grab it NOW, whatever the type/size — the key vanishes from the
  // quoted copy and the CDN copy is often single-use, so there is no second chance.
  const viewOnce = wa.isViewOnce(m.message);
  if (mi && (/^image\/|webp/.test(mi.mimetype) || smallAudio || viewOnce)) {
    try {
      const buf = await wa.downloadBuffer(bot.sock, { key: m.key, message: wa.unwrap(m.message) });
      if (buf) rec.media = saveMedia(id, rec.id, mi.mimetype, buf);
      save(id);
    } catch {}
  }
}

// Ingest a history-sync snapshot (chats + messages). No media download.
function ingestHistory(id, h) {
  try {
    if (h.contacts && h.contacts.length) ingestContacts(id, h.contacts);
    const names = {};
    for (const c of h.chats || []) names[c.id] = c.name || c.subject || null;
    for (const c of h.contacts || []) if (c.id) names[c.id] = names[c.id] || c.name || c.notify || null;
    const msgs = h.messages || [];
    for (const m of msgs) {
      if (!m.message || !m.key || !m.key.remoteJid) continue;
      const jid = m.key.remoteJid;
      if (jid === 'status@broadcast') continue;
      const rec = toRecord(m);
      const mi = wa.mediaInfo(m.message);
      if (!renderable(rec, mi)) continue; // skip protocol / empty messages
      const a = acc(id);
      if (mi) rememberNode(id, rec.id, m.key, wa.unwrap(m.message));
      pushMessage(id, jid, rec, { name: names[jid] || undefined, history: true });
    }
    // seed names for chats with no messages yet
    for (const c of h.chats || []) {
      if (!c.id || c.id === 'status@broadcast') continue;
      const a = acc(id);
      if (!a.chats.has(c.id) && (c.name || c.subject)) {
        a.chats.set(c.id, { jid: c.id, name: c.name || c.subject, group: c.id.endsWith('@g.us'), lastText: '', ts: (c.conversationTimestamp ? Number(c.conversationTimestamp) * 1000 : Date.now()), unread: 0 });
      }
    }
    save(id);
  } catch (e) { console.error('[store] ingestHistory', e.message); }
}

// Record a message WE sent from the replica (so it shows instantly).
// Pass `buffer` to also persist the outgoing media so it renders.
function recordOutgoing(id, jid, { text = '', kind = 'text', mimetype = null, fileName = null, buffer = null, id: realId = null } = {}) {
  const msgId = realId || ('out-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7));
  let media = null;
  if (buffer && mimetype) { try { media = saveMedia(id, msgId, mimetype, buffer); } catch {} }
  const rec = { id: msgId, fromMe: true, author: null, kind, text, mimetype, fileName, media, downloadable: false, ts: Date.now() };
  pushMessage(id, jid, rec);
  return rec;
}

function saveMedia(id, msgId, mimetype, buf) {
  const dir = path.join(MEDIA_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const ext = (mimetype.split('/')[1] || 'bin').split(';')[0].replace('jpeg', 'jpg');
  const name = `${msgId.replace(/[^\w-]/g, '')}.${ext}`;
  fs.writeFileSync(path.join(dir, name), buf);
  return `${id}/${name}`;
}

// Record contacts WhatsApp syncs (your saved address-book names, business
// names, or their pushName). Saved names win over pushName.
function ingestContacts(id, list) {
  const a = acc(id);
  let changed = false;
  for (const c of list || []) {
    if (!c || !c.id) continue;
    const saved = (c.name || c.verifiedName || '').trim();   // address-book / business name
    const notify = (c.notify || '').trim();                  // their own display name
    const prev = a.contacts.get(c.id) || { name: '', saved: false };
    let best = prev.name, isSaved = prev.saved;
    if (saved) { best = saved; isSaved = true; }
    else if (!isSaved && notify) { best = notify; }
    if (best && (best !== prev.name || isSaved !== prev.saved)) {
      a.contacts.set(c.id, { name: best, saved: isSaved });
      const row = a.chats.get(c.id);
      if (row && (isSaved || !row.name || row.name === wa.num(c.id))) row.name = best;
      changed = true;
    }
  }
  if (changed) save(id);
}

// --- Phone numbers behind @lid (hidden-number) chats -----------------------
// WhatsApp now hides real numbers behind @lid identifiers, but it attaches the
// true number to LIVE message stanzas (key.senderPn / key.participantPn) and
// to a `chats.phoneNumberShare` event. We can't unmask old history that came in
// without it, but we capture the number the moment a person sends anything, map
// lid -> number, and remember it for good.
function rememberPn(id, lidJid, pnJid) {
  if (!lidJid || !pnJid) return false;
  if (!String(lidJid).endsWith('@lid')) return false;   // only lids need mapping
  const pn = wa.num(pnJid);
  if (!pn || !/^\d{6,}$/.test(pn)) return false;
  const a = acc(id);
  if (a.lidmap.get(lidJid) === pn) return false;         // already known
  a.lidmap.set(lidJid, pn);
  // stamp it onto the chat row so the dashboard can show it immediately
  const row = a.chats.get(lidJid);
  if (row) row.pn = pn;
  save(id);
  return true;
}

// Real phone number for a jid, or null if still hidden.
function pnFor(id, jid) {
  if (!jid) return null;
  if (jid.endsWith('@g.us')) return null;
  if (jid.endsWith('@lid')) return acc(id).lidmap.get(jid) || null;
  const n = wa.num(jid);
  return /^\d{6,}$/.test(n) ? n : null;
}

// Best display name for a chat: a saved contact name beats whatever the row holds.
function nameFor(id, c) {
  const ct = acc(id).contacts.get(c.jid);
  return (ct && ct.name) ? ct.name : c.name;
}

function chats(id) {
  const a = acc(id);
  return [...a.chats.values()]
    .map((c) => { const n = nameFor(id, c); const pn = pnFor(id, c.jid); return (n === c.name && (c.pn || null) === pn) ? c : { ...c, name: n, pn }; })
    .sort((x, y) => y.ts - x.ts);
}

// The oldest real (WhatsApp, not locally-sent) message in a chat — the anchor
// for requesting older history from WhatsApp via fetchMessageHistory.
function oldestKey(id, jid) {
  const arr = acc(id).messages.get(jid) || [];
  for (const rec of arr) { // sorted oldest-first
    if (rec.id && !String(rec.id).startsWith('out-')) {
      return {
        key: { remoteJid: jid, fromMe: !!rec.fromMe, id: rec.id, participant: rec.author || undefined },
        ts: Math.floor(rec.ts / 1000),
      };
    }
  }
  return null;
}

// --- Recovering old media -------------------------------------------------
// Media nodes used to live only in memory, so every media message from before
// that fix has no file and no way to fetch one. WhatsApp will re-send history
// on request though, and ingestHistory saves the node BEFORE the duplicate
// check — so re-pulling history over messages we already have backfills their
// nodes, and then the normal download path (which asks the phone to re-upload
// anything the CDN dropped) can get the file.

// Do we still hold a download key for this message? Lets the dashboard tell
// "WhatsApp has dropped this file" apart from "we never saved the key".
function hasNode(id, msgId) {
  const a = acc(id);
  return a.nodes.has(msgId) || a.nodeb.has(msgId);
}

// How many media messages in a chat we currently cannot open at all.
function mediaGaps(id, jid) {
  const a = acc(id);
  const arr = a.messages.get(jid) || [];
  let total = 0, stuck = 0;
  for (const m of arr) {
    if (!m.kind || m.kind === 'text') continue;
    total++;
    if (!m.media && !a.nodes.has(m.id) && !a.nodeb.has(m.id)) stuck++;
  }
  return { total, stuck };
}

// Anchors to ask WhatsApp for history before. fetchMessageHistory returns the
// messages *preceding* an anchor, so stepping an anchor through our own stored
// messages (newest first, one every `chunk`) makes WhatsApp re-deliver the lot.
function historyAnchors(id, jid, chunk = 50, max = 12) {
  const arr = (acc(id).messages.get(jid) || [])
    .filter((m) => m.id && !String(m.id).startsWith('out-'))
    .slice()
    .sort((x, y) => (y.ts || 0) - (x.ts || 0)); // newest first
  const out = [];
  for (let i = 0; i < arr.length && out.length < max; i += chunk) {
    const m = arr[i];
    out.push({
      key: { remoteJid: jid, fromMe: !!m.fromMe, id: m.id, participant: m.author || undefined },
      ts: Math.floor((m.ts || 0) / 1000),
    });
  }
  return out;
}

function messages(id, jid) {
  const a = acc(id);
  return a.messages.get(jid) || [];
}

function markRead(id, jid) {
  const a = acc(id);
  const c = a.chats.get(jid);
  if (c && c.unread) { c.unread = 0; save(id); }
}

// Lazily download a media message's file and return its relative path (or null).
async function fetchMedia(id, bot, msgId) {
  const a = acc(id);
  // already saved?
  for (const arr of a.messages.values()) {
    const rec = arr.find((x) => x.id === msgId);
    if (rec && rec.media) return rec.media;
    if (rec) {
      // live node from this session, else the persisted one (survives restarts)
      let node = a.nodes.get(msgId);
      if (!node) {
        const nb = a.nodeb.get(msgId);
        const message = nb && decodeNode(nb.m);
        if (message) node = { key: nb.k, message };
      }
      if (!node) return null;
      const buf = await wa.downloadBuffer(bot.sock, node);
      if (!buf) return null;
      rec.media = saveMedia(id, msgId, rec.mimetype || 'application/octet-stream', buf);
      save(id);
      return rec.media;
    }
  }
  return null;
}

// Every media message for an account, newest first — powers the Media gallery.
// kind: 'all' | 'image' | 'video' | 'audio' | 'sticker' | 'document'
function mediaIndex(id, { kind = 'all', chatJid = null, limit = 400 } = {}) {
  const a = acc(id);
  const out = [];
  for (const [jid, arr] of a.messages) {
    if (chatJid && jid !== chatJid) continue;
    const row = a.chats.get(jid);
    const name = nameFor(id, row || { jid, name: wa.num(jid) });
    for (const m of arr) {
      if (!m.kind || m.kind === 'text') continue;
      if (kind !== 'all' && m.kind !== kind) continue;
      out.push({
        id: m.id, jid, name: name || wa.num(jid), group: jid.endsWith('@g.us'),
        kind: m.kind, mimetype: m.mimetype, fileName: m.fileName,
        text: (m.text || '').slice(0, 80), fromMe: !!m.fromMe, ts: m.ts,
        ready: !!m.media, // already on disk (otherwise fetched on click)
      });
    }
  }
  out.sort((x, y) => y.ts - x.ts);
  return out.slice(0, limit);
}

// Media we hold a key for but have no file for — the ones worth asking the
// phone to re-upload. Newest first: those are likeliest to still exist.
function stuckMedia(id, { chatJid = null, kind = 'all', limit = 5000 } = {}) {
  const a = acc(id);
  const out = [];
  for (const [jid, arr] of a.messages) {
    if (chatJid && jid !== chatJid) continue;
    for (const m of arr) {
      if (!m.kind || m.kind === 'text') continue;
      if (kind !== 'all' && m.kind !== kind) continue;
      if (m.media) continue;                       // already on disk
      if (!a.nodes.has(m.id) && !a.nodeb.has(m.id)) continue; // no key: nothing to retry
      out.push({ id: m.id, jid, kind: m.kind, ts: m.ts, bytes: m.fileLength || 0 });
    }
  }
  out.sort((x, y) => y.ts - x.ts);
  return out.slice(0, limit);
}

function mediaPath(rel) { return path.join(MEDIA_DIR, rel); }

function setAvatar(id, jid, url) { acc(id).avatars.set(jid, url); }
function getAvatar(id, jid) { return acc(id).avatars.get(jid); }

module.exports = {
  ingestLive, ingestHistory, ingestContacts, recordOutgoing,
  chats, messages, oldestKey, markRead, fetchMedia, mediaIndex, mediaPath,
  mediaGaps, historyAnchors, hasNode, stuckMedia,
  rememberPn, pnFor,
  setAvatar, getAvatar, MEDIA_DIR,
};
