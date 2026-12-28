// Tiny AI text helper for the fun commands. Uses an OpenAI-compatible chat
// endpoint (Groq by default). Everything here is best-effort: if there's no
// API key, or the request fails / times out, gen() returns null and the caller
// falls back to its built-in static line. No customer data is ever sent — only
// the generic prompts the fun commands pass in.
const config = require('../../config');

function cfg() { return config.ai || {}; }
function enabled() { return !!cfg().apiKey; }

// Returns generated text (trimmed) or null on any problem.
async function gen(system, user, { maxTokens = 120, temperature = 1.05 } = {}) {
  if (!enabled()) return null;
  const c = cfg();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const r = await fetch(`${c.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.apiKey}` },
      body: JSON.stringify({
        model: c.model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        max_tokens: maxTokens,
        temperature,
      }),
      signal: ctrl.signal,
    });
    if (!r.ok) return null;
    const d = await r.json();
    const text = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
    return text ? String(text).trim().replace(/^["']|["']$/g, '') : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { enabled, gen };
