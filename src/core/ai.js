// Tiny AI text helper. Speaks the OpenAI chat shape, which both providers in
// config understand: `main` (Gemini when a key is set, else Groq) does the
// thinking, `search` (always Groq) is the one that can read the web.
//
// Everything here is best-effort: with no API key, or on any failure or
// timeout, gen() returns null and the caller falls back to its static line.
// No customer data is ever sent — only the prompts the commands pass in.
const config = require('../../config');

function cfg(which) { return (which === 'search' ? config.aiSearch : config.ai) || {}; }
function enabled(which) { return !!cfg(which).apiKey; }

// The whole conversation in, one reply out. Returns { text, error }: error is
// a short human sentence, never an object, so a command can show it as-is.
async function chat(messages, { which = 'main', maxTokens = 700, temperature = 0.7, timeout = 45000, tools = null } = {}) {
  const c = cfg(which);
  if (!c.apiKey) return { text: null, error: 'No API key set for that one.' };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const body = {
      model: c.model,
      messages,
      max_tokens: maxTokens,
      temperature,
      // Thinking models spend the reply budget on thinking unless told not to,
      // and answer with nothing at all. Gemini refuses 'none', so config says 'low'.
      ...(c.reasoning ? { reasoning_effort: c.reasoning } : {}),
      ...(tools ? { tools } : {}),
    };
    const r = await fetch(`${c.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.apiKey}` },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = await r.json().catch(() => null);

    if (data && data.error) {
      const m = String(data.error.message || '');
      if (/rate limit|quota|RESOURCE_EXHAUSTED/i.test(m)) {
        return { text: null, error: "That model's free allowance for today is used up. Try the other one." };
      }
      return { text: null, error: m.slice(0, 160) || `Refused (HTTP ${r.status}).` };
    }
    if (!r.ok) return { text: null, error: `The model answered with HTTP ${r.status}.` };

    const choice = (data && data.choices && data.choices[0]) || {};
    const msg = choice.message || {};
    const text = msg.content ? String(msg.content).trim() : '';
    // A tool call is a valid answer: the caller decides what to do with it.
    if (!text && !(msg.tool_calls || []).length) {
      return { text: null, error: 'It thought about it and said nothing. Try asking again.' };
    }
    return { text, error: null, model: c.model, message: msg, toolCalls: msg.tool_calls || [] };
  } catch (e) {
    return { text: null, error: e.name === 'AbortError' ? 'It took too long to answer.' : `Could not reach it (${e.message}).` };
  } finally {
    clearTimeout(timer);
  }
}

// What the fun commands use: one prompt, a short line back, null on any problem.
async function gen(system, user, { maxTokens = 120, temperature = 1.05 } = {}) {
  const { text } = await chat(
    [{ role: 'system', content: system }, { role: 'user', content: user }],
    { maxTokens, temperature, timeout: 20000 },
  );
  return text ? text.replace(/^["']|["']$/g, '') : null;
}

module.exports = { enabled, gen, chat, cfg };
