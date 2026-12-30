const fs = require('fs');
const path = require('path');
const file = path.join(process.cwd(), 'src', 'commands', 'downloads', 'downloads.js');
let src = fs.readFileSync(file, 'utf8');
if (src.includes('function toH264')) { console.log('already patched'); process.exit(0); }
const re = /await ctx\.sendFile\(file, (\{[^}]*\})\);/g;
const hits = src.match(re) || [];
console.log('sendFile hits', hits.length);
if (hits.length !== 1) { console.error('unexpected hit count'); process.exit(1); }
src = src.replace(re, 'await ctx.sendFile(await toH264(file), $1);');
const helper = [
  '',
  '// transcode to H.264/AAC so WhatsApp Desktop on Windows can play it',
  'async function toH264(file) {',
  '  try {',
  "    const { execFile } = require('child_process');",
  "    const cfg = require('../../../config');",
  "    const bin = (cfg && cfg.bin && cfg.bin.ffmpeg) || 'ffmpeg';",
  "    const out = file.replace(/\.mp4$/i, '') + '-h264.mp4';",
  "    const args = ['-y', '-i', file, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out];",
  "    await new Promise((res, rej) => execFile(bin, args, { timeout: 240000, maxBuffer: 1 << 24 }, (e, so, se) => e ? rej(new Error(String(se || e.message).slice(0, 400))) : res()));",
  '    return out;',
  '  } catch (e) {',
  "    console.error('[h264]', String(e));",
  '    return file;',
  '  }',
  '}',
  ''
].join('\n');
fs.writeFileSync(file, src + helper, 'utf8');
console.log('patched');
