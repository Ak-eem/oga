const ai = require('../../core/ai');
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
async function getJSON(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'oga-bot', Accept: 'application/json' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

const ROASTS = [
  "You bring everybody so much joy... when you leave the room.",
  "You're proof that even WhatsApp has bugs.",
  "I'd agree with you but then we'd both be wrong.",
  "Your secrets are safe with me. I never even listen.",
  "You have the perfect face for radio.",
];
const PICKUPS = [
  "Are you Wi-Fi? Because I'm feeling a connection.",
  "Are you airtime? Because I always run out of you.",
  "Do you have a map? I keep getting lost in your eyes.",
  "If you were a vegetable you'd be a cute-cumber.",
];
const TRUTHS = [
  "What's the last lie you told?", "Who was your first crush?",
  "What's your biggest fear?", "What's the most embarrassing thing in your search history?",
  "Have you ever ghosted someone? Why?",
];
const DARES = [
  "Text your crush 'hi' right now.", "Send the 5th photo in your gallery here.",
  "Speak in only questions for the next 3 messages.", "Change your DP to a potato for 10 minutes.",
];
const WYR = [
  "Would you rather be rich and lonely, or broke with great friends?",
  "Would you rather never use data again, or never use WhatsApp again?",
  "Would you rather fight 1 horse-sized duck or 100 duck-sized horses?",
];
const RIDDLES = [
  { q: "What has keys but can't open locks?", a: "a piano" },
  { q: "What gets wetter the more it dries?", a: "a towel" },
  { q: "What has a head and a tail but no body?", a: "a coin" },
];

module.exports = [
  { name: 'joke', category: 'fun', desc: 'Random joke', async run(ctx) {
    try { const d = await getJSON('https://official-joke-api.appspot.com/random_joke'); return ctx.reply(`${d.setup}\n\n${d.punchline} 😄`); }
    catch { return ctx.reply("Why did the dev go broke? He used up all his cache. 😄"); }
  }},
  { name: 'fact', category: 'fun', desc: 'Random fact', async run(ctx) {
    try { const d = await getJSON('https://uselessfacts.jsph.pl/api/v2/facts/random?language=en'); return ctx.reply('💡 ' + d.text); }
    catch { return ctx.reply('💡 Honey never spoils.'); }
  }},
  { name: 'quote', category: 'fun', desc: 'Inspiring quote', async run(ctx) {
    try { const d = await getJSON('https://api.quotable.io/random'); return ctx.reply(`"${d.content}"\n— ${d.author}`); }
    catch { return ctx.reply('"The best time to start was yesterday. The next best is now."'); }
  }},
  { name: 'roast', category: 'fun', desc: 'Roast someone', usage: 'roast @user', async run(ctx) {
    const who = ctx.mentions[0] ? `@${ctx.mentions[0].split('@')[0]} ` : '';
    const line = await ai.gen(
      'You are a witty roast bot. Reply with ONE short, clever, playful roast. PG-13, no slurs, no genuinely cruel or hateful content. Max 25 words. No preamble.',
      'Give me a fresh roast line.', { maxTokens: 60 });
    return ctx.reply(who + (line || pick(ROASTS)));
  }},
  { name: 'pickup', aliases: ['rizz'], category: 'fun', desc: 'A cheesy pickup line', async run(ctx) {
    const line = await ai.gen(
      'You write cheesy, funny, wholesome pickup lines. Reply with ONE line only. PG-13. Max 25 words. No preamble.',
      'Give me a fresh cheesy pickup line.', { maxTokens: 60 });
    return ctx.reply('😏 ' + (line || pick(PICKUPS)));
  }},
  { name: 'truth', category: 'fun', desc: 'Truth question', async run(ctx) {
    const line = await ai.gen(
      'You create fun "truth" questions for a truth-or-dare game. Reply with ONE question only. PG-13, nothing that exposes real private danger. Max 20 words. No preamble.',
      'Give me a truth question.', { maxTokens: 50 });
    return ctx.reply('🫢 ' + (line || pick(TRUTHS)));
  }},
  { name: 'dare', category: 'fun', desc: 'A dare', async run(ctx) {
    const line = await ai.gen(
      'You create fun, SAFE dares for a WhatsApp truth-or-dare game. Reply with ONE dare only. Harmless, legal, nothing risky, NSFW, or that could hurt someone. Max 20 words. No preamble.',
      'Give me a dare.', { maxTokens: 50 });
    return ctx.reply('😈 ' + (line || pick(DARES)));
  }},
  { name: 'wyr', category: 'fun', desc: 'Would you rather', async run(ctx) {
    const line = await ai.gen(
      'You create "would you rather" questions. Reply with exactly one, formatted "Would you rather X or Y?". Fun, PG-13. No preamble.',
      'Give me a would-you-rather question.', { maxTokens: 60 });
    return ctx.reply('🤔 ' + (line || pick(WYR)));
  }},
  { name: 'riddle', category: 'fun', desc: 'A riddle (answer hidden as a spoiler)', async run(ctx) {
    let q = null, a = null;
    const raw = await ai.gen(
      'You create short riddles. Reply with EXACTLY one line in the format: riddle text | answer. The answer must be one to four words. No extra text.',
      'Give me a riddle.', { maxTokens: 80 });
    if (raw && raw.includes('|')) { const [rq, ra] = raw.split('|'); q = rq.trim(); a = ra.trim(); }
    if (!q || !a) { const r = pick(RIDDLES); q = r.q; a = r.a; }
    return ctx.reply(`🧩 ${q}\n\n_Answer: ||${a}||_`);
  }},
  { name: 'ship', category: 'fun', desc: 'Ship two people', usage: 'ship @a @b', async run(ctx) {
    const pct = Math.floor(Math.random() * 101);
    return ctx.reply(`💘 Love score: *${pct}%* ${pct > 70 ? '🔥' : pct > 40 ? '😊' : '💀'}`);
  }},
  { name: 'rate', category: 'fun', desc: 'Rate anything /10', usage: 'rate my jollof', async run(ctx) {
    return ctx.reply(`I rate "${ctx.body || 'that'}" a *${Math.floor(Math.random() * 11)}/10*.`);
  }},
];
