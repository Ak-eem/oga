const db = require('../../core/db');

function levelFor(xp) { return Math.floor(0.1 * Math.sqrt(xp)) + 1; }
const DAY = 86400000;

module.exports = [
  { name: 'rank', aliases: ['level', 'xp'], category: 'level', desc: 'Your level and XP', async run(ctx) {
    const u = db.user(ctx.sender);
    u.level = levelFor(u.xp);
    return ctx.reply(`🏅 *${ctx.senderName}*\nLevel: ${u.level}\nXP: ${u.xp}\nCoins: ${u.coins} 🪙`);
  } },
  { name: 'balance', aliases: ['bal', 'wallet'], category: 'level', desc: 'Your coins', async run(ctx) {
    return ctx.reply(`🪙 You have *${db.user(ctx.sender).coins}* coins.`);
  } },
  { name: 'daily', category: 'level', desc: 'Claim daily coins', async run(ctx) {
    const u = db.user(ctx.sender);
    const left = DAY - (Date.now() - u.lastDaily);
    if (left > 0) { const h = Math.ceil(left / 3600000); return ctx.reply(`⏳ Come back in ~${h}h for your daily.`); }
    const amt = 100 + Math.floor(Math.random() * 150);
    u.coins += amt; u.lastDaily = Date.now(); u.xp += 20; db.save();
    return ctx.reply(`🎁 You claimed *${amt}* coins! Balance: ${u.coins}`);
  } },
  { name: 'work', category: 'level', desc: 'Work for coins (hourly)', async run(ctx) {
    const u = db.user(ctx.sender);
    const left = 3600000 - (Date.now() - u.lastWork);
    if (left > 0) { const m = Math.ceil(left / 60000); return ctx.reply(`😮‍💨 Rest small. Work again in ${m}m.`); }
    const jobs = ['sold recharge cards', 'coded a landing page', 'drove Uber', 'traded forex', 'sold puff-puff'];
    const amt = 40 + Math.floor(Math.random() * 120);
    u.coins += amt; u.lastWork = Date.now(); u.xp += 10; db.save();
    return ctx.reply(`💼 You ${jobs[Math.floor(Math.random()*jobs.length)]} and earned *${amt}* coins.`);
  } },
  { name: 'give', aliases: ['pay'], category: 'level', desc: 'Give coins to someone', usage: 'give @user 50', async run(ctx) {
    const target = ctx.mentions[0] || (await ctx.getQuoted())?.author;
    const amt = parseInt(ctx.args.find((a) => /^\d+$/.test(a)));
    if (!target || !amt) return ctx.reply(`${ctx.prefix}give @user 50`);
    const me = db.user(ctx.sender);
    if (me.coins < amt) return ctx.reply('You no get enough coins.');
    me.coins -= amt; db.user(target).coins += amt; db.save();
    return ctx.reply(`✅ Sent *${amt}* coins to @${target.split('@')[0]}.`);
  } },
  { name: 'slots', aliases: ['slot'], category: 'level', desc: 'Bet coins on slots', usage: 'slots 50', async run(ctx) {
    const bet = parseInt(ctx.args[0]);
    const u = db.user(ctx.sender);
    if (!bet || bet < 1) return ctx.reply(`${ctx.prefix}slots <amount>`);
    if (u.coins < bet) return ctx.reply('Not enough coins.');
    const em = ['🍒', '🍋', '🔔', '💎', '7️⃣'];
    const r = [0, 0, 0].map(() => em[Math.floor(Math.random() * em.length)]);
    let win = 0;
    if (r[0] === r[1] && r[1] === r[2]) win = bet * 5;
    else if (r[0] === r[1] || r[1] === r[2] || r[0] === r[2]) win = bet * 2;
    u.coins += win - bet; db.save();
    return ctx.reply(`🎰 ${r.join(' ')}\n${win ? `You won *${win}*! ` : 'You lost. '}Balance: ${u.coins}`);
  } },
  { name: 'coinflip', aliases: ['cf'], category: 'level', desc: 'Bet on heads/tails', usage: 'coinflip heads 50', async run(ctx) {
    const side = (ctx.args[0] || '').toLowerCase();
    const bet = parseInt(ctx.args[1]);
    const u = db.user(ctx.sender);
    if (!['heads', 'tails'].includes(side) || !bet) return ctx.reply(`${ctx.prefix}coinflip heads 50`);
    if (u.coins < bet) return ctx.reply('Not enough coins.');
    const res = Math.random() < 0.5 ? 'heads' : 'tails';
    const won = res === side;
    u.coins += won ? bet : -bet; db.save();
    return ctx.reply(`🪙 ${res}! You ${won ? `won *${bet}*` : `lost ${bet}`}. Balance: ${u.coins}`);
  } },
  { name: 'leaderboard', aliases: ['lb', 'top'], category: 'level', desc: 'Richest players', async run(ctx) {
    const top = Object.entries(db.data.users)
      .sort((a, b) => b[1].coins - a[1].coins).slice(0, 10);
    if (!top.length) return ctx.reply('No players yet.');
    const medal = ['🥇', '🥈', '🥉'];
    return ctx.reply('🏆 *Top 10 (coins)*\n' + top.map(([jid, u], i) =>
      `${medal[i] || (i + 1) + '.'} ${u.name || jid.split('@')[0]} — ${u.coins}`).join('\n'));
  } },
];
