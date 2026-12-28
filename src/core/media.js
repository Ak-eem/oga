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
async function playSong(query) {
  return ytDownload((out, extra = []) => [
    ...jsRuntimeArgs(config), ...ytAuthArgs(config), ...extra,
    '--no-playlist', '--default-search', 'ytsearch1',
    '-x', '--audio-format', 'mp3', '--audio-quality', '0',
    '-o', out.replace('.mp3', '.%(ext)s'), '--', query,
  ], 'mp3');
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
