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

// yt-dlp: download best audio as mp3 from a URL.
async function ytAudio(url) {
  const out = tmp('mp3');
  await run(config.bin.ytdlp, [
    '--no-playlist', '-x', '--audio-format', 'mp3', '--audio-quality', '0',
    '-o', out.replace('.mp3', '.%(ext)s'), '--', url,
  ], { timeout: 300000 });
  return out;
}

// yt-dlp: download video (mp4, capped height for size) from a URL.
async function ytVideo(url, maxHeight = 720) {
  const base = tmp('mp4');
  await run(config.bin.ytdlp, [
    '--no-playlist',
    '-f', `bv*[height<=${maxHeight}][ext=mp4]+ba[ext=m4a]/b[height<=${maxHeight}][ext=mp4]/b`,
    '--merge-output-format', 'mp4',
    '-o', base, '--', url,
  ], { timeout: 300000 });
  return base;
}

// Words that usually mean the result is not the actual song.
const JUNK_TITLE_WORDS = ['lyrics', 'slowed', 'sped up', 'reverb', 'instrumental', 'nightcore', '8d', 'remix'];

function normText(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function tokensOf(s) {
  return normText(s).split(/[^a-z0-9]+/).filter(Boolean);
}

// Score one yt-dlp search entry against the user's query (higher is better).
function scoreCandidate(entry, query) {
  const q = normText(query);
  const title = normText(entry.title);
  const uploader = normText(entry.uploader || entry.channel || entry.uploader_id || '');
  const titleTokens = tokensOf(title);

  const parts = q.split(' - ');
  const artist = parts.length > 1 ? normText(parts[0]) : '';
  const songName = parts.length > 1 ? normText(parts.slice(1).join(' - ')) : q;
  const artistTokens = tokensOf(artist);
  const songTokens = tokensOf(songName);

  let score = 0;

  if (artistTokens.length) {
    const hits = artistTokens.filter((t) => titleTokens.includes(t)).length;
    score += (hits / artistTokens.length) * 40;
  }
  if (songTokens.length) {
    const hits = songTokens.filter((t) => titleTokens.includes(t)).length;
    score += (hits / songTokens.length) * 50;
  }

  for (const w of JUNK_TITLE_WORDS) {
    if (title.includes(w) && !q.includes(w)) score -= 25;
  }

  if (uploader) {
    if (/ - topic$/.test(uploader)) score += 15;
    if (artist && uploader.includes(artist)) score += 15;
    else if (artistTokens.length && artistTokens.every((t) => uploader.includes(t))) score += 10;
  }

  const dur = Number(entry.duration);
  if (Number.isFinite(dur) && dur > 0) {
    if (dur >= 60 && dur <= 600) score += 10;
    else if (dur > 600) score -= 10;
    else score -= 5;
  }

  return score;
}

function ffmpegLocationArgs() {
  try {
    const loc = config.bin.ffmpeg;
    if (loc && fs.existsSync(loc)) return ['--ffmpeg-location', loc];
  } catch {}
  return [];
}

// Metadata-only YouTube search: returns parsed JSON entries, no download.
async function ytSearch(query, count = 5) {
  const { stdout } = await run(config.bin.ytdlp, [
    '--no-playlist', '--flat-playlist', '--dump-json', `ytsearch${count}:${query}`,
  ], { timeout: 120000 });
  const entries = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;
    try {
      const entry = JSON.parse(text);
      if (entry && entry.id) entries.push(entry);
    } catch { /* ignore non-JSON lines */ }
  }
  return entries;
}

// yt-dlp: search YouTube for a song name, pick the best match, return its audio.
async function playSong(query) {
  const out = tmp('mp3');
  const commonArgs = [
    ...ffmpegLocationArgs(),
    '-x', '--audio-format', 'mp3', '--audio-quality', '0',
    '-o', out.replace('.mp3', '.%(ext)s'),
  ];

  // Step 1: metadata-only search, then pick the highest-scoring candidate.
  let url = null;
  try {
    const entries = await ytSearch(query, 5);
    if (entries.length) {
      const best = entries
        .map((entry, i) => ({ entry, i, score: scoreCandidate(entry, query) }))
        .sort((a, b) => b.score - a.score || a.i - b.i)[0];
      if (best && best.entry && best.entry.id) url = `https://www.youtube.com/watch?v=${best.entry.id}`;
    }
  } catch { /* search failed: fall back to single-query behaviour */ }

  if (url) {
    await run(config.bin.ytdlp, ['--no-playlist', ...commonArgs, '--', url], { timeout: 300000 });
    return out;
  }

  // Fallback: original single-query behaviour.
  await run(config.bin.ytdlp, ['--no-playlist', '--default-search', 'ytsearch1', ...commonArgs, '--', query], { timeout: 300000 });
  return out;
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
