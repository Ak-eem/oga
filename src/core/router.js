// Parses an incoming Baileys message and runs the matching command, enforcing
// prefix, permissions, cooldowns and the group allowlist.
const config = require('../../config');
const db = require('./db');
const queue = require('./queue');
const wa = require('./wautil');
const access = require('./access');
const { resolve } = require('./loader');
const { buildCtx } = require('./ctx');

function parse(text) {
  const prefix = db.setting('prefix') || config.prefix;
  if (!text || !text.startsWith(prefix)) return null;
  const without = text.slice(prefix.length).trim();
  if (!without) return null;
  const parts = without.split(/\s+/);
  const command = parts.shift().toLowerCase();
  return { prefix, command, args: parts, body: without.slice(command.length).trim() };
}

// Decide whether the bot should react to this chat at all (before parsing).
function chatAllowed({ isGroup, isOwner, groupEnabled }) {
  const mode = db.setting('mode') || config.mode;
  if (mode === 'private') return isOwner;
  if (mode === 'open') return true;
  // allowlist: owner anywhere, plus groups switched on
  if (isOwner) return true;
  if (isGroup) return groupEnabled;
  return false; // strangers in DMs are ignored
}

async function handle(bot, m) {
  const text = wa.textOf(m.message);
  const parsed = parse(text);
  if (!parsed) return;

  const cmd = resolve(bot.registry, parsed.command);
  const looksLikeCmd = /^[a-z0-9]/i.test(parsed.command);
  if (!cmd && !looksLikeCmd) return; // e.g. "..." in normal chat: stay silent

  const chatId = m.key.remoteJid;
  const isGroup = chatId.endsWith('@g.us');
  const fromMe = !!m.key.fromMe;
  const sender = fromMe ? (bot.me || wa.userJid(config.owner))
    : (isGroup ? (m.key.participant || m.participant) : chatId);
  const senderNum = wa.num(sender);
  const isOwner = access.isOwner(senderNum, fromMe);
  const g = isGroup ? db.group(chatId) : null;
  const mode = db.setting('mode') || config.mode;

  const deny = () => {
    if (!queue.allow(sender, isGroup ? chatId : null)) return;
    return bot.sendText(chatId, 'go fuck yourself', m);
  };

  // ".bot on/off" must work even in a not-yet-enabled group — handle gate loosely:
  const gateOverride = (parsed.command === 'bot' && isOwner) || parsed.command === 'auth';
  if (!gateOverride && !chatAllowed({ isGroup, isOwner, groupEnabled: g && g.enabled })) {
    if (!isOwner && mode === 'private') return deny();
    return;
  }

  if (!cmd) {
    if (!isOwner) return deny();
    return; // unknown command from owner: stay silent
  }

  // Banned users (bot-level); owner is immune.
  if (!isOwner && db.user(sender).banned) return deny();

  // Permission checks.
  if (cmd.ownerOnly && !isOwner) return deny();
  if (cmd.permanentOnly && !access.isPermanentOwner(senderNum, fromMe)) {
    return bot.sendText(chatId, 'Temporary access cannot use this one.', m);
  }
  if (cmd.groupOnly && !isGroup) {
    return isOwner ? bot.sendText(chatId, 'This one na for groups only.', m) : deny();
  }

  // Cooldown (owner is exempt).
  if (!isOwner && !queue.allow(sender, isGroup ? chatId : null)) return;

  // Blue-tick the triggering message (unless ghost mode is on).
  bot.markRead(m);

  let ctx;
  try {
    ctx = await buildCtx(bot, m, parsed);
  } catch (e) {
    console.error('[router] ctx build failed:', e.message);
    return;
  }

  if (cmd.adminOnly && isGroup && !ctx.isAdmin && !isOwner) {
    return ctx.reply('go fuck yourself');
  }

  try {
    await cmd.run(ctx);
  } catch (e) {
    console.error(`[router] ${cmd.name} failed:`, e);
    try { await ctx.reply('Wahala: ' + (e.message || 'something broke')); } catch {}
  }
}

module.exports = { handle, parse };
