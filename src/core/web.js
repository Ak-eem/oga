// Small HTTP helpers for commands that call public APIs: JSON + binary fetch
// with a browser-ish User-Agent and a timeout. Throws on non-2xx / timeout so
// callers can catch and show a friendly message.
const dns = require('dns').promises;
const net = require('net');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// Several commands fetch a URL that came from a third-party API's response
// (TikWM's video src, yt-dlp fallback download links, ...) rather than a URL
// hardcoded in our own source. If that API is compromised, malicious, or just
// buggy, the URL it hands back could point at this machine (e.g. the local
// dashboard) or a cloud metadata address instead of the real content — and
// we'd fetch it with no restriction. This blocks that, for every caller of
// getJSON/getBuffer/getText, not just the one command that first ran into it.
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 127 || a === 10 || a === 0 || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  const low = ip.toLowerCase();
  return low === '::1' || low.startsWith('fe80:') || low.startsWith('fc') || low.startsWith('fd');
}
async function assertPublicUrl(urlStr) {
  const u = new URL(urlStr);
  if (!/^https?:$/.test(u.protocol)) throw new Error('blocked url: bad scheme');
  if (u.hostname === 'localhost') throw new Error('blocked url: localhost');
  const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error('blocked url: unresolvable host');
  if (addrs.some((a) => isPrivateIp(a.address))) throw new Error('blocked url: private/internal address');
}

// Spreading a caller's headers over ours does NOT override them: a plain
// object with both 'User-Agent' and 'user-agent' is filled by appending, so
// the request goes out with "Mozilla/5.0 ..., oga-bot/1.0" — one malformed
// header that Wikipedia, among others, rate-limits on sight. Headers.set
// replaces whatever the case, so the caller always wins.
function headersWith(defaults, extra) {
  const h = new Headers(defaults);
  for (const [k, v] of Object.entries(extra || {})) h.set(k, v);
  return h;
}

async function getJSON(url, { timeout = 15000, method = 'GET', headers = {}, body = null } = {}) {
  await assertPublicUrl(url);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { method, headers: headersWith({ 'User-Agent': UA, Accept: 'application/json' }, headers), body, signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function getBuffer(url, { timeout = 25000, headers = {} } = {}) {
  await assertPublicUrl(url);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { headers: headersWith({ 'User-Agent': UA }, headers), signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return Buffer.from(await r.arrayBuffer());
  } finally { clearTimeout(t); }
}

async function getText(url, { timeout = 15000, headers = {} } = {}) {
  await assertPublicUrl(url);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { headers: headersWith({ 'User-Agent': UA }, headers), signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

module.exports = { getJSON, getBuffer, getText, assertPublicUrl, isPrivateIp, UA };
