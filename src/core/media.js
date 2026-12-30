// Media helpers wrapping ffmpeg, yt-dlp and sharp.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const config = require('../../config');

const TMP = config.media.tmpDir;
fs.mkdirSync(TMP, { recursive: true });

function run(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 1024 * 1024 * 64, timeout: opts.timeout || 120000, ...opts }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message || '').toString().slice(0, 500)));
      resolve({ stdout, stderr });
    });
  });
}

function tmp(ext) { return path.join(TMP, `out-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`); }

// Turn an image/video/gif file into a WhatsApp sticker (webp).
async function toSticker(input, mimetype = '') {
  const out = tmp('webp');
  const isVideo = /video|gif/.test(mimetype) || /\.(mp4|gif|webm|mov)$/i.test(input);
  if (isVideo) {
    await run(config.bin.ffmpeg, [
      '-y', '-i', input,
      '-vcodec', 'libwebp', '-filter:v',
      "fps=15,scale=320:320:force_original_aspect_ratio=decrease,format=rgba,pad=320:320:(ow-iw)/2:(oh-ih)/2:color=#00000000",
      '-loop', '0', '-preset', 'default', '-an', '-vsync', '0', '-t', '6',
      out,
    ]);
  } else {
    const sharp = require('sharp');
    await sharp(input)
      .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 85 })
      .toFile(out);
  }
  return out;
}

// Sticker (webp) back to png.
async function stickerToImage(input) {
  const sharp = require('sharp');
  const out = tmp('png');
  await sharp(input).png().toFile(out);
  return out;
}

// Extract audio from a video/audio file to mp3.
async function toMp3(input) {
  const out = tmp('mp3');
  await run(config.bin.ffmpeg, ['-y', '-i', input, '-vn', '-ar', '44100', '-ac', '2', '-b:a', '192k', out]);
  return out;
}

// yt-dlp needs a JS runtime to solve YouTube's player challenges.
function jsRuntimeArgs(cfg) {
  return ['--js-runtimes', `node:${cfg.bin.node || process.execPath}`, '--remote-components', 'ejs:github'];
}

// Optional YouTube auth: cookies from a local browser or cookies.txt, and a player client override.
function ytAuthArgs(cfg) {
  const y = cfg.ytdlp || {};
  const args = [];
  if (y.cookiesFromBrowser) args.push('--cookies-from-browser', y.cookiesFromBrowser);
  if (y.cookiesFile) args.push('--cookies', y.cookiesFile);
  if (y.playerClient) args.push('--extractor-args', `youtube:player_client=${y.playerClient}`);
  return args;
}

// Clients that need no PO token (yt-dlp Po-Token-Guide); used for one retry on the bot check.
const YT_FALLBACK_CLIENTS = 'android_vr,web_safari';

// Run yt-dlp; on "Sign in to confirm you're not a bot", retry once with fallback clients.
async function ytDownload(makeArgs, ext) {
  let out = tmp(ext);
  try {
    await run(config.bin.ytdlp, makeArgs(out), { timeout: 300000 });
  } catch (err) {
    if (!/Sign in to confirm/i.test(err.message) || (config.ytdlp || {}).playerClient === YT_FALLBACK_CLIENTS) throw err;
    out = tmp(ext);
    await run(config.bin.ytdlp, makeArgs(out, ['--extractor-args', `youtube:player_client=${YT_FALLBACK_CLIENTS}`]), { timeout: 300000 });
  }
  return out;
}

// yt-dlp: download best audio as mp3 from a URL.
async function ytAudio(url) {
  return ytDownload((out, extra = []) => [
    ...jsRuntimeArgs(config), ...ytAuthArgs(config), ...extra,
    '--no-playlist', '-x', '--audio-format', 'mp3', '--audio-quality', '0',
    '-o', out.replace('.mp3', '.%(ext)s'), '--', url,
  ], 'mp3');
}

// yt-dlp: download video (mp4, capped height for size) from a URL.
async function ytVideo(url, maxHeight = 720) {
  return ytDownload((out, extra = []) => [
    ...jsRuntimeArgs(config), ...ytAuthArgs(config), ...extra,
    '--no-playlist',
    '-f', `bv*[height<=${maxHeight}][ext=mp4]+ba[ext=m4a]/b[height<=${maxHeight}][ext=mp4]/b`,
    '--merge-output-format', 'mp4',
    '-o', out, '--', url,
  ], 'mp4');
}

// yt-dlp: search YouTube for a song name, return first result's audio.
// playSong API fallback: used when yt-dlp/ffmpeg cannot run (low-RAM hosts).
const PLAY_API_TIMEOUT_MS = 120000;
const PLAY_API_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const PLAY_API_DEFAULT_BASE = 'https://knightbotapi.stream';
const PLAY_API_DEFAULT_KEY = 'knight';

// Refuse to fetch a URL that resolves to this machine or its local network —
// a compromised/malicious third-party download API could otherwise hand back
// e.g. http://127.0.0.1:4545/... (the dashboard) or a cloud metadata address,
// and we'd request it with no restriction.
const dns = require('dns').promises;
const net = require('net');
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

async function playFetch(url, headers = {}) {
  await assertPublicUrl(url);
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': PLAY_API_UA, ...headers },
    signal: AbortSignal.timeout(PLAY_API_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

async function playFetchJson(url) {
  const res = await playFetch(url, { Accept: 'application/json' });
  return res.json();
}

function isAudioBuffer(buf) {
  if (!buf || buf.length < 12) return false;
  const head = buf.subarray(0, 12);
  const tag = head.subarray(0, 4).toString('latin1');
  return head.includes('ftyp') || tag.startsWith('ID3') || tag === 'OggS' || tag === 'RIFF'
    || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)
    || head.readUInt32BE(0) === 0x1a45dfa3;
}

function pickAudioUrl(data) {
  if (data && data.success === false) throw new Error(data.message || 'api error');
  const r = (data && (data.result || data.data)) || data || {};
  const url = r.download || r.dl_url || r.dl || r.downloadUrl || r.download_url || r.audio || r.mp3 || r.url;
  if (typeof url !== 'string' || !/^https?:\/\//.test(url)) throw new Error('no audio url in response');
  if (/googlevideo\.com|youtube\.com\/videoplayback/.test(url)) throw new Error('ip-locked url');
  return url;
}

async function searchYouTubeUrl(query) {
  const res = await playFetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
    Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9',
  });
  const html = await res.text();
  const m = html.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
  if (!m) throw new Error('youtube search returned no results');
  return `https://www.youtube.com/watch?v=${m[1]}`;
}

async function playViaApi(query) {
  const cfg = (config && config.ytdlp) || {};
  const base = cfg.apiUrl || PLAY_API_DEFAULT_BASE;
  const key = cfg.apiKey || PLAY_API_DEFAULT_KEY;
  const q = String(query || '').trim();
  if (!q) throw new Error('empty query');
  const errors = [];
  const attempt = async (name, fn) => {
    try {
      return await fn();
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
      return null;
    }
  };
  const download = async (audioUrl, headers = {}) => {
    const res = await playFetch(audioUrl, { Accept: '*/*', 'Accept-Encoding': 'identity', ...headers });
    const buf = Buffer.from(await res.arrayBuffer());
    if (!isAudioBuffer(buf)) throw new Error('response is not audio');
    const file = tmp('mp3');
    await fs.promises.writeFile(file, buf);
    return file;
  };
  const direct = /^https?:\/\//i.test(q) ? q : null;

  let file = await attempt('knight', async () => {
    const param = direct ? `url=${encodeURIComponent(direct)}` : `query=${encodeURIComponent(q)}`;
    const data = await playFetchJson(`${base}/api/download/ytaudio?apikey=${encodeURIComponent(key)}&format=128kbps&${param}`);
    return download(pickAudioUrl(data));
  });
  if (file) return file;

  const watchUrl = direct || await attempt('search', () => searchYouTubeUrl(q));
  if (!watchUrl) throw new Error(`all download APIs failed (${errors.join('; ')})`);

  file = await attempt('princetechn', async () => {
    const data = await playFetchJson(`https://api.princetechn.com/api/download/ytmp3?apikey=prince_tech_api_azfsbshfb&url=${encodeURIComponent(watchUrl)}`);
    return download(pickAudioUrl(data), { Referer: 'https://www.youtube.com/' });
  });
  if (file) return file;

  file = await attempt('hector', async () => {
    const data = await playFetchJson(`https://yt-dl.officialhectormanuel.workers.dev?url=${encodeURIComponent(watchUrl)}`);
    if (data && data.status === false) throw new Error(data.message || 'api error');
    return download(pickAudioUrl(data));
  });
  if (file) return file;

  file = await attempt('prexzy', async () => {
    const data = await playFetchJson(`https://prexzyapis.com/download/ytmp3?url=${encodeURIComponent(watchUrl)}`);
    if (!data || data.status !== true) throw new Error(data.message || 'api error');
    return download(pickAudioUrl(data), { Referer: 'https://www.youtube.com/' });
  });
  if (file) return file;

  throw new Error(`all download APIs failed (${errors.join('; ')})`);
}
// Set PLAY_API_FALLBACK=false in .env to test yt-dlp alone, with no fallback
// to the third-party download APIs. Defaults on (true) when unset.
const PLAY_API_FALLBACK = process.env.PLAY_API_FALLBACK !== 'false';

async function playSong(query) {
  try {
    return await ytDownload((out, extra = []) => [
      ...jsRuntimeArgs(config), ...ytAuthArgs(config), ...extra,
      '--no-playlist', '--default-search', 'ytsearch1',
      '-x', '--audio-format', 'mp3', '--audio-quality', '0',
      '-o', out.replace('.mp3', '.%(ext)s'), '--', query,
    ], 'mp3');
  } catch (err) {
    if (!PLAY_API_FALLBACK) throw new Error(`playSong failed: yt-dlp: ${err.message} (API fallback disabled)`);
    try {
      return await playViaApi(query);
    } catch (apiErr) {
      throw new Error(`playSong failed: yt-dlp: ${err.message}; api: ${apiErr.message}`);
    }
  }
}

function sizeOk(file) {
  try { return fs.statSync(file).size <= config.media.maxBytes; } catch { return false; }
}

function sizeMB(file) {
  try { return (fs.statSync(file).size / 1024 / 1024).toFixed(1); } catch { return '?'; }
}

// Remove temp files older than an hour.
function sweep() {
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(TMP)) {
      const p = path.join(TMP, f);
      if (now - fs.statSync(p).mtimeMs > 3600000) fs.unlinkSync(p);
    }
  } catch {}
}

module.exports = {
  run, tmp, toSticker, stickerToImage, toMp3,
  ytAudio, ytVideo, playSong, sizeOk, sizeMB, sweep,
};
