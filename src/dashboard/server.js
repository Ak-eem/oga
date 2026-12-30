// Local server behind the WhatsApp-style replica UI.
// It lists your linked accounts and, for each, serves the chats / messages /
// media the bot has stored, and sends replies back through the bot's session.
// This page IS the window into each account — there is no WhatsApp Web to open.
const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('../core/store');
const QRCode = require('qrcode');

const PAGE = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
const num = (jid) => (jid || '').split('@')[0].split(':')[0];
const CT = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.webp': 'image/webp', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
};

function startDashboard(manager, port = 4545) {
  // ---- bulk media re-fetch ------------------------------------------------
  // WhatsApp drops media from its servers after a couple of weeks. Asking for
  // it again makes Baileys fall back to a media-retry receipt, which tells the
  // PHONE to upload the file once more. Nothing is re-sent to anyone, but the
  // phone pays the upload, so this runs as a paced background job you can stop.
  const retry = {
    running: false, stop: false, id: null, chat: null,
    total: 0, done: 0, ok: 0, failed: 0, bytes: 0, started: 0, finished: 0,
  };

  async function runRetry(id, chatJid, limit) {
    const b = manager.get(id);
    const items = store.stuckMedia(id, { chatJid, limit });
    Object.assign(retry, {
      running: true, stop: false, id, chat: chatJid || 'all',
      total: items.length, done: 0, ok: 0, failed: 0, bytes: 0,
      started: Date.now(), finished: 0,
    });
    for (const it of items) {
      if (retry.stop) break;
      try {
        const rel = await store.fetchMedia(id, b, it.id);
        if (rel) {
          retry.ok++;
          try { retry.bytes += fs.statSync(store.mediaPath(rel)).size; } catch { /* size is cosmetic */ }
        } else retry.failed++;
      } catch { retry.failed++; }
      retry.done++;
      await new Promise((r) => setTimeout(r, 1200)); // don't hammer the phone
    }
    retry.running = false;
    retry.finished = Date.now();
  }

  async function accountsJson() {
    const out = [];
    for (const b of manager.list()) {
      let pic = null, name = null;
      try {
        if (b.ready && b.me) {
          name = (b.sock.user && b.sock.user.name) || null;
          pic = await b.sock.profilePictureUrl(b.me, 'image').catch(() => null);
        }
      } catch {}
      out.push({
        id: b.id, number: b.me ? num(b.me) : null, name: name || null, pic,
        ready: !!b.ready, active: manager.active === b.id,
        pairing: manager.pairCodes.get(b.id) || null,
      });
    }
    return out;
  }

  function body(req) {
    return new Promise((res) => {
      let d = ''; req.on('data', (c) => (d += c));
      req.on('end', () => { try { res(JSON.parse(d || '{}')); } catch { res({}); } });
    });
  }
  const json = (r, o) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };

  const server = http.createServer(async (req, res) => {
    try {
      // Only serve the local dashboard page itself: blocks other websites from
      // calling this API through your browser (CSRF / DNS rebinding).
      const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
      const origin = req.headers.origin;
      if (!hosts.includes(req.headers.host) || (origin && !hosts.some((h) => origin === `http://${h}`))) {
        res.writeHead(403); return res.end('forbidden');
      }
      const url = new URL(req.url, 'http://x');
      const q = url.searchParams;

      if (url.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(PAGE); }

      if (url.pathname === '/api/accounts') return json(res, await accountsJson());

      if (url.pathname === '/api/sync') {
        const b = manager.get(q.get('id'));
        const s = b && b.sync ? b.sync : { active: false, progress: null, chats: 0, messages: 0 };
        return json(res, { active: !!s.active, progress: s.progress, chats: s.chats, messages: s.messages, ready: !!(b && b.ready) });
      }

      if (url.pathname === '/api/open' && req.method === 'POST') {
        const { id } = await body(req);
        const b = manager.get(id);
        if (!b) return json(res, { ok: false, error: 'no such account' });
        manager.active = id;
        return json(res, { ok: true, ready: !!b.ready });
      }

      if (url.pathname === '/api/chats') {
        return json(res, manager.chats(q.get('id')));
      }

      if (url.pathname === '/api/messages') {
        return json(res, manager.messages(q.get('id'), q.get('chat')));
      }

      if (url.pathname === '/api/loadmore' && req.method === 'POST') {
        const { id, chatId } = await body(req);
        const b = manager.get(id);
        if (!b || !b.ready) return json(res, { ok: false, error: 'account not connected' });
        const anchor = store.oldestKey(id, chatId);
        if (!anchor) return json(res, { ok: false, error: 'nothing to anchor from' });
        try { await b.fetchOlder(50, anchor.key, anchor.ts); return json(res, { ok: true }); }
        catch (e) { return json(res, { ok: false, error: e.message }); }
      }

      // Re-pull a chat's history so WhatsApp re-sends the message nodes for
      // old media (blank stickers, dead voice notes). Paced on purpose — this
      // is a real WhatsApp request, not a local lookup.
      if (url.pathname === '/api/backfill' && req.method === 'POST') {
        const { id, chatId } = await body(req);
        const b = manager.get(id);
        if (!b || !b.ready) return json(res, { ok: false, error: 'account not connected' });
        const before = store.mediaGaps(id, chatId);
        const anchors = store.historyAnchors(id, chatId, 50, 12);
        if (!anchors.length) return json(res, { ok: false, error: 'nothing to anchor from' });
        let asked = 0;
        for (const a of anchors) {
          try { await b.fetchOlder(50, a.key, a.ts); asked++; } catch { /* keep going */ }
          await new Promise((r) => setTimeout(r, 1500));
        }
        await new Promise((r) => setTimeout(r, 3000)); // let the history events land
        const after = store.mediaGaps(id, chatId);
        return json(res, {
          ok: true, asked, total: after.total,
          before: before.stuck, after: after.stuck,
          recovered: Math.max(0, before.stuck - after.stuck),
        });
      }

      if (url.pathname === '/api/refetch' && req.method === 'POST') {
        const { id, chatId, limit } = await body(req);
        const b = manager.get(id);
        if (!b || !b.ready) return json(res, { ok: false, error: 'account not connected' });
        if (retry.running) return json(res, { ok: false, error: 'already running', status: retry });
        const total = store.stuckMedia(id, { chatJid: chatId || null, limit: limit || 5000 }).length;
        if (!total) return json(res, { ok: false, error: 'nothing to re-fetch' });
        runRetry(id, chatId || null, limit || 5000); // deliberately not awaited
        return json(res, { ok: true, total });
      }

      if (url.pathname === '/api/refetch/status') return json(res, retry);

      if (url.pathname === '/api/refetch/stop' && req.method === 'POST') {
        retry.stop = true;
        return json(res, { ok: true });
      }

      if (url.pathname === '/api/read' && req.method === 'POST') {
        const { id, chatId } = await body(req);
        store.markRead(id, chatId);
        return json(res, { ok: true });
      }

      if (url.pathname === '/api/send' && req.method === 'POST') {
        const { id, chatId, text } = await body(req);
        const b = manager.get(id);
        if (!b || !b.ready) return json(res, { ok: false, error: 'account not connected' });
        if (!chatId || !text) return json(res, { ok: false, error: 'missing chat or text' });
        const sent = await b.sendText(chatId, text);
        b.markOwnerActive();
        store.recordOutgoing(id, chatId, { text, id: sent && sent.key && sent.key.id });
        return json(res, { ok: true });
      }

      if (url.pathname === '/api/sendmedia' && req.method === 'POST') {
        const { id, chatId, dataBase64, mimetype, filename, caption } = await body(req);
        const b = manager.get(id);
        if (!b || !b.ready) return json(res, { ok: false, error: 'account not connected' });
        if (!chatId || !dataBase64) return json(res, { ok: false, error: 'missing chat or file' });
        const buffer = Buffer.from(dataBase64, 'base64');
        const sent = await b.sendMedia(chatId, { buffer, mimetype: mimetype || 'application/octet-stream', filename }, { caption });
        b.markOwnerActive();
        const kind = /^image\//.test(mimetype) ? 'image' : /^video\//.test(mimetype) ? 'video' : /^audio\//.test(mimetype) ? 'audio' : 'document';
        store.recordOutgoing(id, chatId, { kind, mimetype, text: caption || '', fileName: filename, buffer: /^image\//.test(mimetype) ? buffer : null, id: sent && sent.key && sent.key.id });
        return json(res, { ok: true });
      }

      // Serve (fetching on demand) a message's media file.
      if (url.pathname === '/api/mediaindex') {
        const id = q.get('id');
        return json(res, store.mediaIndex(id, {
          kind: q.get('kind') || 'all',
          chatJid: q.get('chat') || null,
          limit: Math.min(1000, parseInt(q.get('limit')) || 400),
        }));
      }

      if (url.pathname === '/api/media') {
        const id = q.get('id'); const msg = q.get('msg');
        const b = manager.get(id);
        const rel = await store.fetchMedia(id, b, msg);
        if (!rel) {
          // Tell the two failures apart: 410 means we had the key but WhatsApp
          // no longer serves the file (and the phone would not re-upload it);
          // 404 means we never saved a key, which a history re-pull can fix.
          const had = store.hasNode(id, msg);
          res.writeHead(had ? 410 : 404, { 'Content-Type': 'text/plain' });
          const why = require('../core/wautil').lastMediaError();
          return res.end((had ? 'expired' : 'nokey') + (why ? ': ' + why : ''));
        }
        const abs = store.mediaPath(rel);
        if (!fs.existsSync(abs)) { res.writeHead(404); return res.end('gone'); }
        const ext = path.extname(abs).toLowerCase();
        const type = CT[ext] || 'application/octet-stream';
        const size = fs.statSync(abs).size;
        // Audio/video need byte ranges + a real Content-Length, or Chrome shows
        // an infinite duration and refuses to play (voice notes especially).
        const range = req.headers.range;
        if (range) {
          const mm = /bytes=(\d*)-(\d*)/.exec(range) || [];
          let start = mm[1] ? parseInt(mm[1], 10) : 0;
          let end = mm[2] ? parseInt(mm[2], 10) : size - 1;
          if (!Number.isFinite(start) || start < 0) start = 0;
          if (!Number.isFinite(end) || end >= size) end = size - 1;
          if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
          res.writeHead(206, {
            'Content-Type': type,
            'Content-Length': end - start + 1,
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'max-age=3600',
          });
          return fs.createReadStream(abs, { start, end }).pipe(res);
        }
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'max-age=3600' });
        return fs.createReadStream(abs).pipe(res);
      }

      // Lazy avatar lookup for a chat jid.
      if (url.pathname === '/api/avatar') {
        const id = q.get('id'); const jid = q.get('jid');
        let url2 = store.getAvatar(id, jid);
        if (url2 === undefined) {
          const b = manager.get(id);
          url2 = (b && b.ready) ? await b.sock.profilePictureUrl(jid, 'image').catch(() => null) : null;
          store.setAvatar(id, jid, url2 || null);
        }
        return json(res, { url: url2 || null });
      }

      // Login QR for the selected account, rendered server-side as a data URL.
      if (url.pathname === '/api/qr') {
        const b = manager.get(q.get('id'));
        if (!b) return json(res, { qr: null, state: 'missing', ready: false });
        let qr = null;
        if (!b.ready && b._lastQR) {
          try { qr = await QRCode.toDataURL(b._lastQR, { margin: 1, width: 320 }); } catch (e) { qr = null; }
        }
        return json(res, { qr, state: b.loginState || 'unknown', ready: !!b.ready });
      }

      // Request a pairing code for an account — starts it first if needed.
      if (url.pathname === '/api/pair' && req.method === 'POST') {
        const { id, number } = await body(req);
        const b = manager.get(id);
        if (!b) return json(res, { ok: false, error: 'no such account' });
        const n = (number || '').replace(/[^0-9]/g, '');
        if (!n) return json(res, { ok: false, error: 'give the number with country code' });
        if (!b.sock) {
          await b.start();
          await new Promise((r) => setTimeout(r, 1500));
        }
        try {
          const code = await b.requestPairCode(n);
          return json(res, { ok: true, code });
        } catch (e) { return json(res, { ok: false, error: e.message }); }
      }

      if (url.pathname === '/api/link' && req.method === 'POST') {
        const { id, number } = await body(req);
        const nid = (id || `acct${manager.list().length + 1}`).replace(/[^\w-]/g, '');
        const n = (number || '').replace(/\D/g, '');
        if (!n) return json(res, { ok: false, error: 'give the number with country code' });
        if (manager.accounts.has(nid)) return json(res, { ok: false, error: 'that id already exists' });
        const b = manager.add(nid, n);
        b.start().catch(() => {});
        return json(res, { ok: true, id: nid });
      }

      res.writeHead(404); res.end('not found');
    } catch (e) {
      res.writeHead(500); res.end(String(e.message));
    }
  });

  server.listen(port, '127.0.0.1', () => console.log(`[oga] dashboard at http://localhost:${port}`));
  return server;
}

module.exports = { startDashboard };
