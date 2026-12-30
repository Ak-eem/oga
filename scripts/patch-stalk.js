const fs = require('fs');
const path = require('path');
const file = path.join(process.cwd(), 'src', 'commands', 'stalk', 'stalk.js');
let src = fs.readFileSync(file, 'utf8');
if (src.includes('/* tiktokstalk-worker-v1 */')) { console.log('already patched'); process.exit(0); }
const block = fs.readFileSync(path.join(process.cwd(), 'scripts', 'patch-block.txt'), 'utf8');
fs.writeFileSync(file, src.replace(/\s*$/, '\n') + '\n' + block + '\n', 'utf8');
console.log('patched, new size', fs.statSync(file).size);
