// Account ban-risk health check, remaining daily/hourly/minute send budget,
// session diagnostics, and active anti-ban / mode flags.
const config = require('../../../config');
const db = require('../../core/db');
const wa = require('../../core/wautil');

function fmtMs(ms) {
  let s = Math.max(0, Math.floor((ms || 0) / 1000));
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60); s %= 60;
  return [d && `${d}d`, h && `${h}h`, m && `${m}m`, `${s}s`].filter(Boolean).join(' ');
}

module.exports = {
  name: 'health',
  aliases: ['accstatus', 'risk'],
  category: 'core',
  ownerOnly: true,
  desc: 'Check account ban risk level, remaining daily commands/sends, and session health',
  usage: 'health',
  async run(ctx) {
    const bot = ctx.bot || {};
    const meNum = bot.me ? wa.num(bot.me) : 'unknown';
    const mode = db.setting('mode') || config.mode;
    const ab = bot.antiban;

    const afkOn = !!(db.setting(`afk:${bot.id || 'main'}`) || db.setting('afk'));
    const autoAfk = db.setting('autoafk') ?? { enabled: true, minutes: 10 };
    const flags = [
      `mode:${mode}`,
      `ghost:${bot.ghost ? 'ON' : 'OFF'}`,
      `autoreact:${db.setting('autoreact') ? 'ON' : 'OFF'}`,
      `autoread:${db.setting('autoread') ? 'ON' : 'OFF'}`,
      `chatbot:${db.setting('chatbot') ? 'ON' : 'OFF'}`,
      `afk:${afkOn ? 'ON' : 'OFF'}`,
      `autoafk:${autoAfk.enabled ? `${autoAfk.minutes || 10}m` : 'OFF'}`,
    ].join(' · ');

    if (!ab || typeof ab.getStats !== 'function') {
      return ctx.reply(
        `╭─〔 *🩺 Account Health* 〕\n` +
        `┃ 📱 Account : *${bot.id || 'main'}* (+${meNum})\n` +
        `┃ 🔌 Status  : ${bot.ready ? '🟢 Connected' : '🔴 Disconnected'}\n` +
        `┃ 🛡️ Anti-ban: ⚠️ Not active (no live send stats)\n` +
        `┃ ⚙️ Flags   : ${flags}\n` +
        `╰───────────⬣`
      );
    }

    let s;
    try { s = ab.getStats(); } catch (e) { return ctx.reply('Could not read health stats: ' + e.message); }

    const h = s.health || {};
    const hs = h.stats || {};
    const r = s.rateLimiter || {};
    const lim = r.limits || {};
    const dt = s.deliveryTracker || {};

    const riskEmoji = { low: '🟢', medium: '🟡', high: '🟠', critical: '🔴' }[h.risk] || '⚪';
    const riskLabel = String(h.risk || 'unknown').toUpperCase();

    const perMin = lim.perMinute ?? '-';
    const perHr = lim.perHour ?? '-';
    const perDay = lim.perDay ?? '-';
    const usedMin = r.lastMinute ?? 0;
    const usedHr = r.lastHour ?? 0;
    const usedDay = r.lastDay ?? 0;
    const leftMin = typeof perMin === 'number' ? Math.max(0, perMin - usedMin) : '?';
    const leftHr = typeof perHr === 'number' ? Math.max(0, perHr - usedHr) : '?';
    const leftDay = typeof perDay === 'number' ? Math.max(0, perDay - usedDay) : '?';

    const speedPct = typeof r.currentFactor === 'number' ? `${Math.round(r.currentFactor * 100)}%` : '100%';
    const deliv = typeof dt.deliveryRate === 'number' ? `${Math.round(dt.deliveryRate * 100)}% (${dt.deliveredInWindow}/${dt.sentInWindow})` : 'n/a (need ≥10 sends)';
    const reasons = Array.isArray(h.reasons) && h.reasons.length ? h.reasons.join('; ') : 'None';

    const out =
      `╭─〔 *🩺 Account Health & Limits* 〕\n` +
      `┃ 📱 Account : *${bot.id || 'main'}* (+${meNum})\n` +
      `┃ 🔌 Status  : ${bot.ready ? '🟢 Connected' : '🔴 Disconnected'} · Up ${fmtMs(hs.uptimeMs)}\n` +
      `┃\n` +
      `┃ ${riskEmoji} *Ban Risk:* *${riskLabel}* (score ${h.score ?? '-'}/100)\n` +
      `┃ ⚡ Throttle : ${speedPct} capacity\n` +
      `┃ ⚠️ Signals  : ${hs.disconnectsLastHour ?? 0} disconnects/hr · ${hs.failedMessagesLastHour ?? 0} fails/hr · 403:${hs.forbiddenErrors ?? 0} · 463:${hs.timelockErrors ?? 0}\n` +
      `┃ 📬 Delivery : ${deliv}\n` +
      `┃ 🔍 Reasons  : ${reasons}\n` +
      `┃\n` +
      `┃ 📊 *Commands / Sends Remaining*\n` +
      `┃   • Today   : *${leftDay}* left  (${usedDay}/${perDay} used)\n` +
      `┃   • This hr : *${leftHr}* left  (${usedHr}/${perHr} used)\n` +
      `┃   • This min: *${leftMin}* left  (${usedMin}/${perMin} used)\n` +
      `┃   • Session : ${s.messagesAllowed ?? 0} sent · ${s.messagesBlocked ?? 0} blocked · ${r.knownChats ?? 0} chats\n` +
      `┃\n` +
      `┃ ⚙️ *Active Settings*\n` +
      `┃   ${flags}\n` +
      (h.recommendation ? `┃\n┃ 💡 ${h.recommendation}\n` : '') +
      `╰───────────⬣\n` +
      `_Note: every reply and autoreact counts toward your send limits._`;

    return ctx.reply(out);
  },
};
