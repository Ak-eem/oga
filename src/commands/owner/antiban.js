// Shows the baileys-antiban middleware status for this account.
module.exports = {
  name: 'antiban', aliases: ['ab', 'protection'], category: 'owner', ownerOnly: true,
  desc: 'Show anti-ban protection status',
  async run(ctx) {
    const ab = ctx.bot && ctx.bot.antiban;
    if (!ab || typeof ab.getStats !== 'function') {
      return ctx.reply('🛡️ Anti-ban middleware is not active on this account.\n_(Built-in send pacing + cooldowns still apply.)_');
    }
    let s;
    try { s = ab.getStats(); } catch (e) { return ctx.reply('Could not read anti-ban stats: ' + e.message); }
    const h = s.health || {};
    const r = s.rateLimiter || {};
    const lim = r.limits || {};
    const emoji = { low: '🟢', medium: '🟡', high: '🟠', critical: '🔴' }[h.risk] || '⚪';
    const out =
      `╭─〔 *🛡️ Anti-ban Status* 〕\n` +
      `┃ ${emoji} Risk: *${String(h.risk || 'unknown').toUpperCase()}*  (score ${h.score != null ? h.score : '-'})\n` +
      `┃ ✅ Sent: ${s.messagesAllowed != null ? s.messagesAllowed : 0}   ⛔ Blocked: ${s.messagesBlocked != null ? s.messagesBlocked : 0}\n` +
      `┃\n` +
      `┃ 📊 Rate used / limit\n` +
      `┃   • per min : ${r.lastMinute != null ? r.lastMinute : 0} / ${lim.perMinute != null ? lim.perMinute : '-'}\n` +
      `┃   • per hr  : ${r.lastHour != null ? r.lastHour : 0} / ${lim.perHour != null ? lim.perHour : '-'}\n` +
      `┃   • per day : ${r.lastDay != null ? r.lastDay : 0} / ${lim.perDay != null ? lim.perDay : '-'}\n` +
      (h.recommendation ? `┃\n┃ 💡 ${h.recommendation}\n` : '') +
      `╰───────────⬣\n` +
      `_presence/typing off · warm-up graduated · auto-reply & entropy disabled_`;
    return ctx.reply(out);
  },
};
