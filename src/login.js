// Temporary, token-protected login page. Shows the QR (as a data URL) or asks
// for a phone number to request a pairing code, so linking never needs the
// terminal. Only node:http and the existing qrcode dep are used; it writes no
// files and makes no outbound requests. It closes itself after 15 minutes, and
// the caller can close it early (e.g. when the bot reports it is ready).
const http = require('node:http');
const QRCode = require('qrcode');

const LIFETIME_MS = 15 * 60 * 1000;

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Oga login</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 16px; font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #e6e8ee; }
  main { max-width: 420px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 16px; }
  .card { background: #171a21; border: 1px solid #262b36; border-radius: 10px; padding: 16px; margin-bottom: 14px; }
  .label { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: #8b94a7; margin-bottom: 8px; }
  #status { font-size: 16px; }
  #qr { display: block; width: 100%; max-width: 300px; margin: 0 auto; border-radius: 8px; background: #fff; }
  #code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 30px; font-weight: 700; letter-spacing: 2px; text-align: center; }
  input { width: 100%; padding: 10px; border-radius: 8px; border: 1px solid #2c3242; background: #0f1115; color: inherit; font-size: 16px; }
  button { width: 100%; margin-top: 10px; padding: 10px; border: 0; border-radius: 8px; background: #2f6fed; color: #fff; font-size: 15px; cursor: pointer; }
  button:disabled { opacity: .6; cursor: default; }
  .hint { font-size: 13px; color: #8b94a7; line-height: 1.45; }
  .err { font-size: 13px; color: #ff8a8a; min-height: 18px; }
</style>
</head>
<body>
<main>
  <h1>Oga login</h1>

  <div class="card">
    <div class="label">Status</div>
    <div id="status">Starting…</div>
  </div>

  <div class="card" id="qrCard" hidden>
    <div class="label">Scan in WhatsApp</div>
    <div class="hint">WhatsApp &gt; Linked devices &gt; Link a device, then scan this code.</div>
    <img id="qr" alt="Login QR code" width="300" height="300">
  </div>

  <div class="card" id="codeCard" hidden>
    <div class="label">Pairing code</div>
    <div id="code">&nbsp;</div>
    <div class="hint">WhatsApp &gt; Linked devices &gt; Link a device &gt; Link with phone number instead, then enter this code. It expires in about 2 minutes — request a new one if it runs out.</div>
  </div>

  <div class="card">
    <div class="label">Link with phone number</div>
    <div class="hint">Country code first, digits only.</div>
    <input id="phone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="2348012345678">
    <button id="pair">Get pairing code</button>
    <div class="err" id="err"></div>
  </div>

  <p class="hint">This page closes itself 15 minutes after startup.</p>
</main>
<script>
(function () {
  var token = new URLSearchParams(location.search).get('token') || '';
  var q = '?token=' + encodeURIComponent(token);
  var statusEl = document.getElementById('status');
  var qrCard = document.getElementById('qrCard');
  var qrImg = document.getElementById('qr');
  var codeCard = document.getElementById('codeCard');
  var codeEl = document.getElementById('code');
  var errEl = document.getElementById('err');
  var pairBtn = document.getElementById('pair');
  var lastQr = '';

  function labelFor(s) {
    if (s.ready) return 'Connected';
    if (s.status === 'qr') return 'Waiting for QR scan';
    if (s.status === 'pair') return 'Waiting for pairing code';
    return 'Waiting for WhatsApp';
  }

  async function refresh() {
    try {
      var r = await fetch('/api/status' + q, { cache: 'no-store' });
      if (!r.ok) { statusEl.textContent = 'Unauthorized or closed (' + r.status + ')'; return; }
      var s = await r.json();
      statusEl.textContent = labelFor(s);
      if (s.pairCode) { codeEl.textContent = s.pairCode; codeCard.hidden = false; }
      if (s.hasQr) {
        var jr = await fetch('/api/qr' + q, { cache: 'no-store' });
        if (jr.ok) {
          var j = await jr.json();
          if (j.qr && j.qr !== lastQr) { lastQr = j.qr; qrImg.src = j.qr; qrCard.hidden = false; }
        }
      }
    } catch (e) { /* page closed or server gone */ }
  }

  pairBtn.addEventListener('click', async function () {
    errEl.textContent = '';
    pairBtn.disabled = true;
    try {
      var phone = document.getElementById('phone').value || '';
      var r = await fetch('/api/pair' + q, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: phone }),
      });
      var j = await r.json();
      if (j.code) { codeEl.textContent = j.code; codeCard.hidden = false; }
      else { errEl.textContent = j.detail || j.error || 'failed'; }
    } catch (e) { errEl.textContent = 'request failed'; }
    pairBtn.disabled = false;
    refresh();
  });

  refresh();
  setInterval(refresh, 3000);
})();
</script>
</body>
</html>`;

// Start the page. Returns null when no token is configured (never starts
// unprotected). `bot` is the Bot instance to read the QR, status and pair code
// from.
function startLogin({ bot, port = process.env.PORT, token = process.env.DASHBOARD_TOKEN } = {}) {
  if (!token) {
    console.error('[login] DASHBOARD_TOKEN is not set — login page not started');
    return null;
  }
  const listenPort = Number(port) || 3000;
  let closed = false;
  let timer = null;

  const send = (res, code, type, body) => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };
  const json = (res, code, obj) => send(res, code, 'application/json', JSON.stringify(obj));

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    // Every request (page and API) must carry the token.
    if (url.searchParams.get('token') !== token) return json(res, 403, { error: 'forbidden' });

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return send(res, 200, 'text/html; charset=utf-8', PAGE);
    }

    if (req.method === 'GET' && url.pathname === '/api/status') {
      return json(res, 200, {
        status: bot.loginState || 'starting',
        ready: !!bot.ready,
        hasQr: !!bot._lastQR,
        pairCode: bot.pairCode || null,
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/qr') {
      const qr = bot._lastQR;
      if (!qr) return json(res, 404, { error: 'no qr yet' });
      QRCode.toDataURL(qr, { margin: 1, width: 320 })
        .then((dataUrl) => json(res, 200, { qr: dataUrl }))
        .catch(() => json(res, 500, { error: 'qr render failed' }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/pair') {
      let raw = '';
      req.on('data', (c) => { raw += c; if (raw.length > 4096) req.destroy(); });
      req.on('end', () => {
        let phone = '';
        try { phone = String((JSON.parse(raw || '{}').phone) || ''); } catch { phone = raw; }
        if (!phone.replace(/\D/g, '')) return json(res, 400, { error: 'phone required' });
        Promise.resolve()
          .then(() => bot.requestPairCode(phone))
          .then((code) => json(res, 200, { code }))
          .catch((e) => json(res, 502, { error: 'pairing failed', detail: e.message }));
      });
      return;
    }

    return json(res, 404, { error: 'not found' });
  });

  const close = (why = 'closed') => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    server.close();
    console.log(`[login] login page closed (${why})`);
  };

  timer = setTimeout(() => close('15 min timeout'), LIFETIME_MS);
  if (typeof timer.unref === 'function') timer.unref();

  // Port taken or similar — one clear line, the bot keeps running without it.
  server.on('error', (e) => {
    console.error(`[login] login page could not listen on port ${listenPort} (${e.message}) — continuing without it`);
    clearTimeout(timer);
    closed = true;
  });
  server.listen(listenPort, () => {
    console.log(`[login] login page on http://localhost:${listenPort}/?token=<DASHBOARD_TOKEN> — expires in 15 min`);
  });

  return { server, close, port: listenPort };
}

module.exports = { startLogin };
