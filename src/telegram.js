// Optional Telegram bridge: let someone link their WhatsApp to Oga from
// Telegram, without the terminal or the local dashboard. They DM the Telegram
// bot "/link <number>", get the 8-char pairing code back, and type it into
// WhatsApp > Linked devices > "Link with phone number instead".
//
// Setup (.env): make a bot with @BotFather and set its token:
//   TELEGRAM_BOT_TOKEN=123456:ABC...
//   TELEGRAM_OWNER_ID=<your Telegram numeric id>   (for the admin /status command)
//
// No dependency: uses fetch + long polling.
const config = require('../config');

const TOKEN = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const OWNER_ID = (process.env.TELEGRAM_OWNER_ID || '').trim();
const ALLOWED = [...(process.env.TELEGRAM_ALLOWED_IDS || '').split(','), OWNER_ID]
  .map((s) => s.trim()).filter(Boolean);
const API = TOKEN ? `https://api.telegram.org/bot${TOKEN}` : '';

async function tg(method, payload) {
  const r = await fetch(`${API}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  return r.json();
}
function send(chatId, text) {
  return tg('sendMessage', { chat_id: chatId, text, parse_mode: 'Markdown', disable_web_page_preview: true }).catch(() => {});
}

// Admin commands (/status): only owner / explicitly allowed ids. Linking is open.
function isAllowed(id) { return ALLOWED.length === 0 || ALLOWED.includes(String(id)); }

const HELP =
  '*Oga — WhatsApp linker*\n\n' +
  'Link a WhatsApp number to Oga for testing:\n' +
  '`/link <number>`\n' +
  'Number = full international form, digits only (e.g. `2348012345678`).\n\n' +
  '_Linking lets Oga send and read messages through that WhatsApp, like WhatsApp Web. Only link a number you own or have permission to use._\n\n' +
  '`/status` — linked accounts · `/help` — this message';

function startTelegram(manager) {
  if (!TOKEN) { console.log('[tg] Telegram bridge off (set TELEGRAM_BOT_TOKEN in .env to enable).'); return null; }

  async function handleLink(chatId, args) {
    const number = (args[0] || '').replace(/\D/g, '');
    if (!number || number.length < 7) return send(chatId, 'Give the number in full international form:\n`/link 2348012345678`');

    const id = 'tg-' + number;
    const existing = manager.get(id);
    if (existing && existing.ready) return send(chatId, `✅ *${number}* is already linked and connected.`);

    await send(chatId, `🔗 Starting link for *${number}*…\nI'll send your code shortly. On *that* phone:\nWhatsApp → *Linked devices* → *Link a device* → *Link with phone number instead* → type the code.`);

    const b = existing || manager.add(id, number);
    if (!b._tgStarted && !b.ready) { b._tgStarted = true; b.start().catch((e) => send(chatId, '⚠️ Could not start: ' + e.message)); }

    const started = Date.now();
    let lastCode = null;
    const timer = setInterval(async () => {
      if (Date.now() - started > 4 * 60 * 1000) { clearInterval(timer); return; }
      if (b.ready) {
        clearInterval(timer);
        manager.pairCodes.delete(id);
        return send(chatId, `✅ *Linked!* WhatsApp *${number}* is connected to Oga.\nStart testing — send *${config.prefix}menu* in the chat to see commands.`);
      }
      const code = manager.pairCodes.get(id);
      if (code && code !== lastCode) {
        lastCode = code;
        await send(chatId, `🔑 *Pairing code:*\n\n*${code}*\n\nEnter it in WhatsApp → Linked devices → *Link with phone number instead*.\n_(Expires in ~2 min; I'll send a fresh one if it runs out.)_`);
      }
    }, 2500);
  }

  function handleStatus(chatId) {
    const rows = manager.list().map((b) => `• \`${b.id}\` — ${b.ready ? '✅ connected' : '⏳ not connected'}`);
    return send(chatId, '*Accounts:*\n' + (rows.join('\n') || '(none)'));
  }

  async function handleUpdate(u) {
    const msg = u.message || u.edited_message;
    if (!msg || !msg.text) return;
    const chatId = msg.chat.id;
    const fromId = msg.from && msg.from.id;
    const [cmd, ...args] = msg.text.trim().split(/\s+/);
    const c = cmd.toLowerCase().replace(/@.*$/, ''); // strip @botname

    if (c === '/start' || c === '/help') return send(chatId, HELP);
    if (c === '/link') return handleLink(chatId, args);
    if (!isAllowed(fromId)) return send(chatId, '🔒 You are not on the allow-list for admin commands.');
    if (c === '/status') return handleStatus(chatId);
    if (c.startsWith('/')) return send(chatId, 'Unknown command. Try /help.');
  }

  let offset = 0;
  async function poll() {
    try {
      const r = await fetch(`${API}/getUpdates?timeout=50&offset=${offset}`);
      const j = await r.json();
      if (j && j.ok) for (const u of j.result) { offset = u.update_id + 1; handleUpdate(u).catch(() => {}); }
    } catch { await new Promise((r) => setTimeout(r, 3000)); }
    setTimeout(poll, 300);
  }

  tg('setMyCommands', { commands: [
    { command: 'link', description: 'Link a WhatsApp number' },
    { command: 'status', description: 'Show linked accounts' },
    { command: 'help', description: 'How to use this bot' },
  ] }).catch(() => {});

  console.log('[tg] Telegram bridge ON — tester can DM the bot: /link <number>');
  poll();
  return { handleUpdate };
}

module.exports = { startTelegram };
