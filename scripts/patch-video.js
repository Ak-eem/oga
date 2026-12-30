const fs = require('fs');
const p = 'src/commands/stalk/stalk.js';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('tiktokstalk-video')) {
  console.log('already patched');
  process.exit(0);
}
const anchor = 'await ctx.reply(lines.join';
const parts = s.split(anchor);
if (parts.length < 2) {
  console.error('patch-video: anchor not found: ' + anchor);
  process.exit(1);
}
if (parts.length > 2) {
  console.error('patch-video: anchor occurs ' + (parts.length - 1) + ' times, expected exactly 1');
  process.exit(1);
}
const rest = parts[1];
const lines = rest.split('\n');
let offset = -1;
let acc = 0;
for (let i = 0; i < lines.length; i++) {
  if (lines[i].trim() === 'return;') { offset = acc; break; }
  acc += lines[i].length + 1;
}
if (offset < 0) {
  console.error('patch-video: no return; line found after anchor');
  process.exit(1);
}
const insert = '\n' + fs.readFileSync('scripts/insert.txt', 'utf8').replace(/\n+$/, '') + '\n';
const out = parts[0] + anchor + rest.slice(0, offset) + insert + rest.slice(offset);
fs.writeFileSync(p, out);
console.log('patch-video: inserted ' + insert.length + ' chars before return; (offset ' + offset + ')');
