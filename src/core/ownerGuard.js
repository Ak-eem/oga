// Never let the bot keep the owner blocked on WhatsApp.
//
//   numberOf(jid)       — digits from a WhatsApp jid, or ''.
//   isOwnerNumber(num)  — true for config.owner, config.creator and every
//                         .sudo user (the same set access.isPermanentOwner uses).
//   guardBot(bot)       — if the bot's own blocklist contains an owner number,
//                         unblock it. Safe to call any time: silent when the
//                         socket isn't connected yet, one console.error on failure.
//   startWatch(getBots) — runs the check now, then again every 10 minutes.
const config = require('../../config');
const access = require('./access');

const CHECK_MS = 10 * 60 * 1000;

// WhatsApp jids: 2348012345678@s.whatsapp.net, 2348012345678:12@s.whatsapp.net,
// 2348012345678@c.us, or the newer hidden 123...@lid. Returns digits, or ''.
function numberOf(jid) {
  if (jid === null || jid === undefined) return '';
  return String(jid).split('@')[0].split(':')[0].replace(/\D/g, '');
}

function isOwnerNumber(num) {
  const n = num === null || num === undefined ? '' : String(num).replace(/\D/g, '');
  if (!n) return false;
  try { if (access.isPermanentOwner(n)) return true; } catch { /* read config directly below */ }
  try {
    if (n === config.owner || n === config.creator) return true;
    const sudo = require('./db').setting('sudo');
    return Array.isArray(sudo) && sudo.map(numberOf).includes(n);
  } catch { return false; }
}

async function guardBot(bot) {
  try {
    const sock = bot && bot.sock;
    if (!sock || !bot.ready || typeof sock.fetchBlocklist !== 'function') return; // not connected yet
    const list = await sock.fetchBlocklist();
    if (!Array.isArray(list) || !list.length) return;
    for (const jid of list) {
      const num = numberOf(jid);
      if (!isOwnerNumber(num)) continue;
      try {
        await sock.updateBlockStatus(jid, 'unblock');
        console.log('[' + (bot.id || 'bot') + '] unblocked the owner (' + num + ') — it was on the blocklist');
      } catch (e) {
        console.error('[' + (bot.id || 'bot') + '] owner is on the blocklist (' + num + ') and could not be unblocked:',
          (e && e.message) || e);
      }
    }
  } catch (e) {
    console.error('[' + ((bot && bot.id) || 'bot') + '] owner blocklist check failed:', (e && e.message) || e);
  }
}

function startWatch(getBots) {
  const run = () => {
    try {
      const bots = typeof getBots === 'function' ? getBots() : getBots;
      for (const bot of Array.isArray(bots) ? bots : []) guardBot(bot);
    } catch (e) {
      console.error('[ownerGuard] check failed:', (e && e.message) || e);
    }
  };
  run();
  try { return setInterval(run, CHECK_MS); } catch { return null; }
}

module.exports = { numberOf, isOwnerNumber, guardBot, startWatch, CHECK_MS };
