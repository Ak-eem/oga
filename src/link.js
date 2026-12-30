// One-time linking by PHONE NUMBER (no QR scan needed).
// Usage:  node src/link.js 2348012345678
// or set PAIR_NUMBER in .env and run:  node src/link.js
// On the phone: WhatsApp > Linked devices > Link a device >
//   "Link with phone number instead" > type the code it prints.
const config = require('../config');
const { Bot } = require('./core/bot');

const id = (process.argv[3] || 'main').replace(/[^\w-]/g, '');
const number = (process.argv[2] || process.env.PAIR_NUMBER || config.owner || '').replace(/\D/g, '');
if (!number) {
  console.error('Give the number: node src/link.js 2348012345678  (country code, no +)');
  console.error('Optional second arg = account id (default "main"): node src/link.js 2348012345678 work');
  process.exit(1);
}

console.log(`Linking WhatsApp number ${number} (account "${id}") by pairing code...`);
const bot = new Bot({
  id,
  pairNumber: number,
  onReady: () => {
    console.log('\n✓ Linked! Session saved under auth/' + id + '. You can close this and run "Start bot.cmd".');
    setTimeout(() => process.exit(0), 2500);
  },
});
bot.start().catch((e) => { console.error('Link failed:', e.message); process.exit(1); });

// The bot stores the pairing code on bot.pairCode instead of printing it.
let printed = false;
const printCode = (code) => {
  if (printed || !code) return;
  printed = true;
  console.log('\nPairing code: ' + code);
  console.log('On the phone: WhatsApp > Linked devices > Link a device >');
  console.log('  "Link with phone number instead" > type the code above.');
  clearInterval(poll);
};
const poll = setInterval(() => printCode(bot.pairCode), 250);
setTimeout(() => clearInterval(poll), 20000);
