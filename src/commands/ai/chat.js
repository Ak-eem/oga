// .gemini and .groq — ask either model a question, right here in the chat.
//
// Each keeps a short memory per chat so follow-ups make sense ("and him?"),
// which is forgotten after a while or on request. Reply to a message and its
// text goes along as context, so you can ask about something someone sent.
const ai = require('../../core/ai');

const HISTORY = 8;                  // messages kept, user + bot together
const FORGET_AFTER = 20 * 60 * 1000; // a quiet chat starts fresh
const threads = new Map();           // `${which}:${chatId}` -> { at, messages }

const SYSTEM = 'You are a helpful assistant answering inside a WhatsApp chat. '
  + 'Keep it short and plain — a few sentences, no headings, no markdown tables. '
  + 'WhatsApp only understands *bold*, _italic_ and ```code```. Say so plainly when you do not know.';

function thread(key) {
  const t = threads.get(key);
  if (t && Date.now() - t.at < FORGET_AFTER) return t;
  const fresh = { at: Date.now(), messages: [] };
  threads.set(key, fresh);
  return fresh;
}

async function ask(ctx, which, label) {
  const key = `${which}:${ctx.chatId}`;
  const word = (ctx.args[0] || '').toLowerCase();

  if (word === 'reset' || word === 'forget' || word === 'clear') {
    threads.delete(key);
    return ctx.reply(`🧠 Forgotten. ${label} starts fresh.`);
  }

  let question = String(ctx.body || '').trim();

  // Replying to a message asks about that message.
  const quoted = typeof ctx.getQuoted === 'function' ? await ctx.getQuoted() : null;
  const quotedText = quoted && (quoted.text || quoted.caption || quoted.body || '');
  if (quotedText) {
    question = question
      ? `About this message:\n"""${String(quotedText).slice(0, 1500)}"""\n\n${question}`
      : `What do you make of this?\n"""${String(quotedText).slice(0, 1500)}"""`;
  }

  if (!question) {
    return ctx.reply(
      `Ask ${label} something:\n`
      + `${ctx.prefix}${which} why is the sky blue\n`
      + `${ctx.prefix}${which} reset  — forget the conversation\n\n`
      + `_Reply to a message with ${ctx.prefix}${which} to ask about it._`,
    );
  }

  await ctx.react('🤔');
  const t = thread(key);
  const messages = [{ role: 'system', content: SYSTEM }, ...t.messages, { role: 'user', content: question }];

  const { text, error } = await ai.chat(messages, {
    which: which === 'groq' ? 'search' : 'main',
    maxTokens: 900,
    timeout: 60000,
  });

  if (!text) {
    await ctx.react('❌');
    return ctx.reply(`${label} could not answer. ${error}`);
  }

  t.messages.push({ role: 'user', content: question }, { role: 'assistant', content: text });
  t.messages = t.messages.slice(-HISTORY);
  t.at = Date.now();

  await ctx.react('✅');
  return ctx.reply(text);
}

module.exports = [
  {
    // Not 'ai': that already toggles the AI auto-reply mode.
    name: 'gemini', aliases: ['ask'], category: 'ai',
    desc: 'Ask Gemini a question (remembers the last few in this chat)',
    usage: 'gemini <question>  ·  gemini reset',
    run: (ctx) => ask(ctx, 'gemini', 'Gemini'),
  },
  {
    name: 'groq', aliases: ['llama', 'oss'], category: 'ai',
    desc: 'Ask Groq a question — a second opinion, and a separate daily allowance',
    usage: 'groq <question>  ·  groq reset',
    run: (ctx) => ask(ctx, 'groq', 'Groq'),
  },
];
