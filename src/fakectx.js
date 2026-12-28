// A ctx that mimics the Baileys one but prints to the terminal.
// Used by the console and the check script so commands run with no WhatsApp.
const config = require('../config');
const db = require('./core/db');

function fakeSock(log = console.log) {
  return {
    user: { id: `${config.owner || '000'}@s.whatsapp.net`, name: 'You' },
    sendMessage: async (id, content) => {
      if (content && content.text) log('  BOT>', content.text);
      else if (content && content.react) log('  (reacts ' + content.react.text + ')');
      else log('  BOT> [media]');
      return {};
    },
    groupMetadata: async () => ({ subject: 'Test Group', creation: Math.floor(Date.now() / 1000), participants: [] }),
    groupInviteCode: async () => 'FAKECODE',
    groupRevokeInvite: async () => ({}),
    groupUpdateSubject: async () => ({}),
    groupUpdateDescription: async () => ({}),
    groupSettingUpdate: async () => ({}),
    profilePictureUrl: async () => null,
    fetchStatus: async () => ({ status: '' }),
    readMessages: async () => ({}),
    sendPresenceUpdate: async () => ({}),
    updateBlockStatus: async () => ({}),
    updateProfileName: async () => ({}),
    updateProfilePicture: async () => ({}),
    groupRequestParticipantsList: async () => [],
    groupRequestParticipantsUpdate: async () => ({}),
    groupParticipantsUpdate: async (id, jids) => (jids || []).map((j) => ({ jid: j, status: '200' })),
    groupLeave: async () => ({}),
    groupAcceptInvite: async () => 'FAKEGROUP@g.us',
    rejectCall: async () => ({}),
    updateProfileStatus: async () => ({}),
    newsletterMetadata: async () => ({ id: 'x@newsletter', name: 'Test Channel' }),
    newsletterFollow: async () => ({}),
    newsletterUnfollow: async () => ({}),
  };
}

function makeBot(registry, log = console.log) {
  const sock = fakeSock(log);
  return {
    id: 'main', registry, ready: true, me: sock.user.id, sock, client: sock,
    ghost: false,
    setGhost(v) { this.ghost = v; },
    async markRead() {},
    sendText: async (chatId, text) => { log('  BOT>', String(text)); return {}; },
    sendMedia: async (chatId, media, opts) => { log('  BOT> [media]', opts && opts.sendMediaAsSticker ? '(sticker)' : ''); return {}; },
  };
}

function makeCtx(bot, { body = '', command = '', isGroup = false, isOwner = true, isAdmin = true, quoted = null, log = console.log } = {}) {
  const parts = body.trim().split(/\s+/).filter(Boolean);
  const sender = isOwner ? `${config.owner || '000'}@s.whatsapp.net` : '234999@s.whatsapp.net';
  return {
    bot, sock: bot.sock, client: bot.sock, config, db,
    m: { key: { remoteJid: isGroup ? 'group@g.us' : sender }, message: {} },
    msg: null,
    command, args: parts, body, text: body, prefix: db.setting('prefix') || config.prefix,
    isGroup, isOwner, isAdmin,
    chatId: isGroup ? 'group@g.us' : sender,
    groupMeta: isGroup ? { subject: 'Test Group', creation: Math.floor(Date.now() / 1000), participants: [] } : null,
    sender, senderName: isOwner ? 'You' : 'Tester', mentions: [],
    async reply(t) { log('  BOT>', String(t)); },
    async send(t) { log('  BOT>', String(t)); },
    async react(e) { log('  (reacts ' + e + ')'); },
    async sendFile(p) { log('  BOT> [file] ' + p); },
    async sendSticker(p) { log('  BOT> [sticker] ' + p); },
    async saveMedia() { return null; },
    async getQuoted() { return quoted; },
    async quotedText() { return quoted ? quoted.body : ''; },
  };
}

module.exports = { makeBot, makeCtx };
