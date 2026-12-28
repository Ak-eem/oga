// One outgoing queue with a random gap between sends (anti-ban),
// plus per-user and per-group cooldowns.
const config = require('../../config');

const jobs = [];
let running = false;
const lastUser = new Map();  // jid -> timestamp
const lastGroup = new Map(); // groupJid -> timestamp

function rand(min, max) { return Math.floor(min + Math.random() * (max - min)); }

async function pump() {
  if (running) return;
  running = true;
  while (jobs.length) {
    const job = jobs.shift();
    try { await job(); } catch (e) { console.error('[queue] send failed:', e.message); }
    await new Promise((r) => setTimeout(r, rand(config.send.minGap, config.send.maxGap)));
  }
  running = false;
}

// Enqueue an async send function.
function enqueue(fn) {
  jobs.push(fn);
  pump();
}

// Returns true if this chat/user is allowed to trigger a command now (not on cooldown).
function allow(userJid, groupJid) {
  const now = Date.now();
  if (groupJid) {
    if (now - (lastGroup.get(groupJid) || 0) < config.send.groupCooldown) return false;
  }
  if (now - (lastUser.get(userJid) || 0) < config.send.userCooldown) return false;
  lastUser.set(userJid, now);
  if (groupJid) lastGroup.set(groupJid, now);
  return true;
}

module.exports = { enqueue, allow };
