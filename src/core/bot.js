// A Bot wraps ONE WhatsApp account (one Baileys socket).
// The Manager (index.js) can run several, one per linked number.
// Commands never see Baileys directly — they go through ctx, which goes
// through this. Keeps the adapter swappable and the commands portable.
const fs = require('fs');
const path = require('path');
const pino = require('pino');
const baileys = require('@whiskeysockets/baileys');
const config = require('../../config');
const db = require('./db');
const queue = require('./queue');

const makeWASocket = baileys.default || baileys.makeWASocket;
const {
  useMultiFileAuthState, fetchLatestBaileysVersion, makeCacheableSignalKeyStore,
  Browsers, DisconnectReason, jidNormalizedUser,
} = baileys;

// Optional anti-ban middleware (baileys-antiban). Wraps the socket to pace and
// cap sends and watch session health. We DISABLE every feature that would make
// the number look active or send on its own, because this runs ghost/silent on
// a customer-service line.
let wrapSocket = null;
try { ({ wrapSocket } = require('baileys-antiban')); } catch { /* not installed → run without it */ }

// Flat (v3+) config: conservative send pacing + health watching. Presence
// defaults to off and the library never broadcasts presence on its own (that's
// the opt-in HumanEntropyService, which we never start), so the number stays
// silent. warmupDays:0 means no warm-up throttle — these lines are established.
const ANTIBAN_CONFIG = {
  maxPerMinute: 8,
  maxPerHour: 180,
  maxPerDay: 1200,
  minDelayMs: 1200,
  maxDelayMs: 4000,
  warmupDays: 0,                      // no warm-up ramp (established numbers)
  autoPauseAt: 'critical',            // only pause sends if risk hits critical
  logging: false,
  // baileys-antiban keys identical-message detection on
  // content?.text || content?.caption || content?.image?.caption || '' —
  // caption-less media (audio/.play, stickers, reactions) all hash to '' and
  // would block after 3 sends/hour at the default. Raise the identical limit
  // above maxPerHour (180) so the hourly cap is the binding limit for media.
  maxIdenticalMessages: 200,
};
const ANTIBAN_WRAP_OPTS = {
  autoRespondToIncoming: false,    // never auto-reply to anyone
  legitimacySignals: false,        // no typo injection / read-gap into OUR replies
};

const AUTH_ROOT = path.join(__dirname, '..', '..', 'auth');

// The temporary login page is process-wide: at most one at a time, started on
// demand by whichever bot needs linking (see _startLogin).
let loginPage = null;

class Bot {
  constructor({ id = 'main', registry, pairNumber = null,
    onReady, onQR, onPair, onMessage, onGroupParticipants, onHistory, onContacts, onPhoneShare } = {}) {
    this.id = id;
    this.registry = registry;
    this.pairNumber = pairNumber ? String(pairNumber).replace(/\D/g, '') : null;
    this.onReady = onReady;
    this.onQR = onQR;
    this.onPair = onPair;
    this.onMessage = onMessage;
    this.onGroupParticipants = onGroupParticipants;
    this.onHistory = onHistory;
    this.onContacts = onContacts;
    this.onPhoneShare = onPhoneShare;

    this.ready = false;
    this.me = null;             // full jid of this account
    // live history-sync status for the dashboard progress bar
    this.sync = { active: false, progress: null, chats: 0, messages: 0, at: 0 };
    this._syncIdle = null;
    this.sock = null;
    this.client = null;         // alias of sock (ctx compatibility)
    this._pairAsked = false;
    this._login = null;           // handle to the temp login page, if this bot started it
    this._lastQR = null;          // last QR string from WhatsApp (never printed)
    this.pairCode = null;         // last pairing code (never printed)
    this.loginState = 'starting'; // starting | qr | pair | ready
    this._reconnects = 0;
    this._lastOwnerActive = Date.now();
    this._botMsgIds = new Set();
    this.ghost = db.setting(`ghost:${id}`) ?? config.ghost;
    this.logger = pino({ level: 'silent' });
  }

  async start() { return this._connect(); }

  async _connect() {
    this._pairAsked = false; // at most one pairing-code request per new socket
    const dir = path.join(AUTH_ROOT, this.id);
    fs.mkdirSync(dir, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(dir);
    this._saveCreds = saveCreds;

    let version;
    try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* fall back to bundled */ }

    const sock = makeWASocket({
      version,
      logger: this.logger,
      printQRInTerminal: false,
      // Pair as a desktop (WhatsApp lets a companion register that way), but once
      // we have creds, reconnect reporting as Android. WhatsApp only delivers
      // view-once media WITH its key to a phone-like device — reporting Android is
      // what makes .vv work on a linked device (proven against KnightBot on v7).
      browser: state.creds.me ? Browsers.android('13') : ['Ubuntu', 'Chrome', '20.0.04'],
      markOnlineOnConnect: !this.ghost,
      syncFullHistory: true,
      generateHighQualityLinkPreview: false,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, this.logger),
      },
    });
    this.sock = sock;
    this.client = sock;
    this.registered = !!state.creds.registered;

    sock.ev.on('creds.update', saveCreds);

    const onContacts = (cs) => { try { if (this.onContacts) this.onContacts(this, cs || []); } catch (e) { console.error(`[${this.id}] contacts:`, e.message); } };
    sock.ev.on('contacts.upsert', onContacts);
    sock.ev.on('contacts.update', onContacts);

    // WhatsApp shares the real number behind a hidden-number (@lid) chat.
    sock.ev.on('chats.phoneNumberShare', (d) => {
      try { if (this.onPhoneShare && d) this.onPhoneShare(this, d); } catch (e) { console.error(`[${this.id}] phoneShare:`, e.message); }
    });

    // Anti-call: auto-reject incoming calls when the owner has it on.
    sock.ev.on('call', async (calls) => {
      if (!db.setting('anticall')) return;
      for (const c of calls || []) {
        if (c.status !== 'offer') continue;
        try { await sock.rejectCall(c.id, c.from); } catch {}
        try { await this.sendText(c.from, '📵 Sorry, calls are not accepted on this number.'); } catch {}
      }
    });

    this._wire(sock);

    // Wrap the socket with anti-ban protection for all outgoing sends. Event
    // wiring above uses the raw socket; sends/method calls below go through the
    // wrapper (its sendMessage is paced + capped, everything else passes through
    // the prototype). Done after wiring so nothing races the wrap.
    if (wrapSocket) {
      try {
        const safe = wrapSocket(sock, ANTIBAN_CONFIG, undefined, ANTIBAN_WRAP_OPTS);
        // The wrapper reads options.circuitBreaker, which throws when a caller
        // sends with only (jid, content) — e.g. reactions and antilink deletes.
        // Default options to {} so every call path is safe.
        const protectedSend = safe.sendMessage.bind(safe);
        safe.sendMessage = async (jid, content, options) => {
          const r = await protectedSend(jid, content, options || {});
          this._trackSent(r);
          return r;
        };
        this.sock = safe;
        this.client = safe;
        this.antiban = safe.antiban || null;
        console.log(`[${this.id}] anti-ban middleware active (rate-limit + health; presence/auto-reply off)`);
      } catch (e) {
        console.warn(`[${this.id}] anti-ban wrap skipped (${e.message}); sending direct`);
      }
    }
    if (this.sock === sock) {
      const rawSend = sock.sendMessage.bind(sock);
      sock.sendMessage = async (jid, content, options) => {
        const r = await rawSend(jid, content, options || {});
        this._trackSent(r);
        return r;
      };
    }

    // Link by phone-number pairing code instead of QR, if a number was given
    // (PAIR_PHONE env or the constructor arg) and this account isn't registered
    // yet. The code is only stored for the dashboard — it is never printed.
    const phone = this._pairPhone();
    if (phone && !state.creds.registered && !this._pairAsked) {
      this._pairAsked = true;
      setTimeout(() => this.requestPairCode(phone).catch((e) => {
        console.error(`[${this.id}] pairing code failed (${e.message})`);
      }), 3000);
    }
    return sock;
  }

  // Phone number to request a pairing code for: PAIR_PHONE wins over the
  // constructor arg. Digits only; null when neither is set.
  _pairPhone() {
    const raw = process.env.PAIR_PHONE || this.pairNumber;
    const num = raw ? String(raw).replace(/\D/g, '') : '';
    return num || null;
  }

  // Ask WhatsApp for a pairing code and keep it on the instance for the login
  // page. The code itself is never logged.
  async requestPairCode(phone) {
    const num = String(phone || '').replace(/\D/g, '');
    if (!num) throw new Error('phone number required');
    if (!this.sock) throw new Error('socket not ready');
    this._pairAsked = true;
    const code = await this.sock.requestPairingCode(num);
    this.pairCode = code && code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
    this.loginState = 'pair';
    this._startLogin();
    console.log(`[${this.id}] Pairing code requested — open the dashboard`);
    if (this.onPair) this.onPair(this.id, this.pairCode);
    return this.pairCode;
  }

  // Start the temporary login page (src/login.js) when DASHBOARD_TOKEN is set.
  // At most one page per process; returns the handle, or null when disabled or
  // when it could not start. Never throws.
  _startLogin() {
    if (loginPage) return loginPage;
    if (!process.env.DASHBOARD_TOKEN) return null;
    try {
      const { startLogin } = require('../login');
      loginPage = startLogin({
        bot: this,
        port: process.env.PORT || 3000,
        token: process.env.DASHBOARD_TOKEN,
      });
      this._login = loginPage;
    } catch (e) {
      loginPage = null;
      this._login = null;
      console.error(`[${this.id}] login page failed to start (${e.message}) — continuing without it`);
    }
    return this._login;
  }

  // Close the login page this bot started (e.g. once the account links) and
  // clear the process-wide handle.
  _closeLogin(why) {
    if (!this._login) return;
    try { this._login.close(why); } catch {}
    if (loginPage === this._login) loginPage = null;
    this._login = null;
  }

  _wire(sock) {
    sock.ev.on('connection.update', (u) => this._onConnection(u).catch(() => {}));

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const m of messages) {
        if (!m.message) continue;
        // Grab view-once media the instant it arrives (it has its key now; the
        // quoted copy in a .vv reply won't). Fire-and-forget; never throws.
        try { require('./viewonce').cacheViewOnce(m); } catch {}
        try { if (this.onMessage) await this.onMessage(this, m, type); }
        catch (e) { console.error(`[${this.id}] message handler:`, e.message); }
      }
    });

    sock.ev.on('group-participants.update', (u) => {
      try { if (this.onGroupParticipants) this.onGroupParticipants(this, u); } catch {}
    });

    sock.ev.on('messaging-history.set', (h) => {
      // update the sync status the dashboard polls
      if (!this.sync.active) { this.sync.chats = 0; this.sync.messages = 0; } // new sync run
      this.sync.active = true;
      if (typeof h.progress === 'number') this.sync.progress = h.progress;
      this.sync.chats += (h.chats || []).length;
      this.sync.messages += (h.messages || []).length;
      this.sync.at = Date.now();
      // final batch, or no further batches for a while → mark done
      clearTimeout(this._syncIdle);
      const finish = () => { this.sync.active = false; this.sync.progress = 100; };
      if (h.isLatest) finish(); else this._syncIdle = setTimeout(finish, 9000);

      try { if (this.onHistory) this.onHistory(this, h); } catch (e) { console.error(`[${this.id}] history:`, e.message); }
    });
  }

  async _onConnection(u) {
    const { connection, lastDisconnect, qr } = u;

    if (qr && !this.pairNumber) {
      // A QR is never printed to the terminal — it is only stored for the login
      // page. Dedupe by QR string so repeated events don't log in a loop.
      if (qr !== this._lastQR) {
        this._lastQR = qr;
        this.loginState = 'qr';
        console.log(`[${this.id}] Login required — open the dashboard`);
        if (this.onQR) this.onQR(this.id, qr);
      }
      this._startLogin();
    }

    if (connection === 'open') {
      this.ready = true;
      this.loginState = 'ready';
      this._reconnects = 0;
      this._closeLogin('linked');
      this.me = this.sock.user && this.sock.user.id
        ? jidNormalizedUser(this.sock.user.id) : null;
      // The account that actually got linked is always the real owner, no
      // matter what .env says — this stops a stale/shared .env from naming
      // someone who isn't linked to THIS bot as its own owner.
      if (this.me) config.owner = this.me.split('@')[0].split(':')[0];
      console.log(`[${this.id}] ready as ${this.me}`);
      if (this.ghost) this._applyGhost();
      if (this.onReady) this.onReady(this);
    }

    if (connection === 'close') {
      this.ready = false;
      const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output &&
        lastDisconnect.error.output.statusCode;
      if (code === DisconnectReason.loggedOut) {
        console.error(`[${this.id}] logged out on the phone. Delete auth/${this.id} and link again.`);
        return; // don't reconnect a logged-out session
      }
      const wait = Math.min(30000, 2000 * Math.pow(2, this._reconnects++));
      console.error(`[${this.id}] connection closed (code ${code}); reconnecting in ${Math.round(wait / 1000)}s`);
      setTimeout(() => this._connect().catch((e) => console.error(`[${this.id}] reconnect failed:`, e.message)), wait);
    }
  }

  _trackSent(r) {
    const id = r && r.key && r.key.id;
    if (!id) return;
    this._botMsgIds.add(id);
    if (this._botMsgIds.size > 500) this._botMsgIds.delete(this._botMsgIds.values().next().value);
  }

  markOwnerActive() {
    this._lastOwnerActive = Date.now();
    if (db.setting(`afk:${this.id}`)) db.setting(`afk:${this.id}`, null);
    if (db.setting('afk')) db.setting('afk', null);
  }

  async _applyGhost() {
    try { await this.sock.sendPresenceUpdate('unavailable'); } catch {}
  }

  setGhost(on) {
    this.ghost = on;
    db.setting(`ghost:${this.id}`, on);
    if (on) this._applyGhost();
  }

  // Mark a message read (blue ticks) — skipped in ghost mode.
  async markRead(m) {
    if (this.ghost || !m || !m.key) return;
    try { await this.sock.readMessages([m.key]); } catch {}
  }

  // Optional "typing…" / "recording…" shown before a send (opt-in; fights ghost).
  async _maybePresence(chatId, recording = false) {
    const want = recording ? db.setting('autorecording') : db.setting('autotyping');
    if (!want) return;
    try {
      await this.sock.sendPresenceUpdate(recording ? 'recording' : 'composing', chatId);
      await new Promise((r) => setTimeout(r, 800));
    } catch {}
  }

  // --- sending (all spaced through the anti-ban queue) ---

  // Ask WhatsApp for older messages before a known anchor. Results arrive via
  // the messaging-history.set event (on-demand sync) and flow into the store.
  fetchOlder(count, oldestKey, oldestTs) {
    if (!this.sock || typeof this.sock.fetchMessageHistory !== 'function') return Promise.resolve(null);
    return this.sock.fetchMessageHistory(count, oldestKey, oldestTs);
  }

  sendText(chatId, text, quoted = null) {
    return new Promise((resolve, reject) => {
      queue.enqueue(async () => {
        await this._maybePresence(chatId, false);
        try {
          resolve(await this.sock.sendMessage(chatId, { text: String(text) }, quoted ? { quoted } : {}));
        } catch (e) { reject(e); throw e; }
      });
    });
  }

  // media: { buffer, mimetype, filename? }. opts: { caption, sendMediaAsSticker,
  // sendAudioAsVoice, gif }. Builds the right Baileys content from the mimetype.
  sendMedia(chatId, media, opts = {}, quoted = null) {
    return new Promise((resolve, reject) => {
      queue.enqueue(async () => {
        const buf = media.buffer || (media.data ? Buffer.from(media.data, 'base64') : null);
        const mt = media.mimetype || '';
        await this._maybePresence(chatId, /^audio\//.test(mt));
        let content;
        if (opts.sendMediaAsSticker || mt === 'image/webp') {
          let sbuf = buf;
          const pk = db.setting('stickerpack');
          if (pk && pk.on) { try { sbuf = await require('./exif').addExif(sbuf, pk.name, pk.author); } catch {} }
          content = { sticker: sbuf };
        } else if (/^image\//.test(mt)) {
          content = { image: buf, caption: opts.caption };
        } else if (/^video\//.test(mt)) {
          content = { video: buf, caption: opts.caption, gifPlayback: !!opts.gif };
        } else if (/^audio\//.test(mt)) {
          content = { audio: buf, mimetype: opts.sendAudioAsVoice ? 'audio/ogg; codecs=opus' : 'audio/mpeg', ptt: !!opts.sendAudioAsVoice };
        } else {
          content = { document: buf, mimetype: mt || 'application/octet-stream', fileName: media.filename || 'file', caption: opts.caption };
        }
        try {
          resolve(await this.sock.sendMessage(chatId, content, quoted ? { quoted } : {}));
        } catch (e) { reject(e); throw e; }
      });
    });
  }
}

module.exports = { Bot, AUTH_ROOT };
