// .gemini and .groq — ask either model a question, right here in the chat.
//
// Each keeps a short memory per chat so follow-ups make sense ("and him?"),
// which is forgotten after a while or on request. Reply to a message and its
// text goes along as context, so you can ask about something someone sent.
const ai = require('../../core/ai');
const aitools = require('../../core/aitools');
const db = require('../../core/db');

const HISTORY = 8;                  // messages kept, user + bot together
const FORGET_AFTER = 20 * 60 * 1000; // a quiet chat starts fresh
const threads = new Map();           // `${which}:${chatId}` -> { at, messages }

const SYSTEM = 'You are a helpful assistant answering inside a WhatsApp chat. '
  + 'Keep it short and plain — a few sentences, no headings, no markdown tables. '
  + 'WhatsApp only understands *bold*, _italic_ and ```code```. Say so plainly when you do not know. '
  + 'You can look things up: use your tools for anything you are unsure of, anything recent, '
  + 'and any link the user sends, instead of guessing. Say where a fact came from when it matters.';

const MAX_TOOL_ROUNDS = 4;   // enough to look up, read a source and answer

// Searching the web properly is Groq-only and costs a fortune in tokens, so
// ".groq search ..." asks for it deliberately and is rationed like the TikTok
// deep lookup. One measured search ran to 115k of the 200k free daily tokens.
const SEARCH_BUDGET_KEY = 'aiSearchDay';
const SEARCH_PER_DAY = 1;

function searchBudget() {
  const today = new Date().toISOString().slice(0, 10);
  const b = db.setting(SEARCH_BUDGET_KEY) || {};
  return b.day === today ? b : { day: today, used: 0 };
}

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

  // ".groq search <question>" — go and read the web. Rationed, and only Groq.
  let webSearch = false;
  if (word === 'search' || word === 'web') {
    if (which !== 'groq') {
      return ctx.reply(`Only ${ctx.prefix}groq can search the web — Google charges for Gemini's search.\n`
        + `${ctx.prefix}gemini already looks things up on Wikipedia and reads any link you send.`);
    }
    const b = searchBudget();
    if (b.used >= SEARCH_PER_DAY) {
      return ctx.reply('🔍 Already used today\'s web search. One a day: a single search costs over half the free daily allowance.\n\n'
        + `Plain ${ctx.prefix}groq and ${ctx.prefix}gemini still work.`);
    }
    db.setting(SEARCH_BUDGET_KEY, { day: b.day, used: b.used + 1 });
    db.save();
    webSearch = true;
    question = question.replace(/^\s*(search|web)\s*/i, '').trim();
    if (!question) return ctx.reply(`Search for what?\n${ctx.prefix}groq search who won the 2026 afcon`);
  }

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
  const provider = which === 'groq' ? 'search' : 'main';

  let text = null;
  let error = null;

  if (webSearch) {
    // Groq's own browser tool: the only free way to really search the web.
    const r = await ai.chat(messages, { which: 'search', maxTokens: 1200, timeout: 120000, tools: [{ type: 'browser_search' }] });
    text = r.text; error = r.error;
  } else {
    // Everything else: let the model call our free tools until it can answer.
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const last = round === MAX_TOOL_ROUNDS;
      const r = await ai.chat(messages, {
        which: provider, maxTokens: 900, timeout: 60000,
        tools: last ? null : aitools.SPECS,   // final round: answer with what you have
      });
      if (!r.text && !r.toolCalls.length) { error = r.error; break; }
      if (!r.toolCalls.length) { text = r.text; break; }

      messages.push(r.message);
      for (const call of r.toolCalls.slice(0, 3)) {
        const out = await aitools.run(call.function.name, call.function.arguments);
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(out).slice(0, 7000) });
      }
    }
  }

  if (!text) {
    await ctx.react('❌');
    return ctx.reply(`${label} could not answer. ${error || 'It kept looking things up and never finished.'}`);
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
    usage: 'gemini <question>  ·  gemini reset  (looks things up, reads links)',
    run: (ctx) => ask(ctx, 'gemini', 'Gemini'),
  },
  {
    name: 'groq', aliases: ['llama', 'oss'], category: 'ai',
    desc: 'Ask Groq a question — a second opinion, and a separate daily allowance',
    usage: 'groq <question>  ·  groq search <question>  ·  groq reset',
    run: (ctx) => ask(ctx, 'groq', 'Groq'),
  },
];
