// Tiny JSON-backed store. No native build, no experimental flags.
// Single process, so plain in-memory object + debounced save to disk is safe.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'data');
const FILE = path.join(DIR, 'oga.json');

let data = {
  users: {},    // jid -> { name, xp, level, coins, lastDaily, lastWork, banned }
  groups: {},   // groupJid -> { enabled, antilink, welcome, goodbye, warns:{jid:count} }
  settings: {}, // misc key -> value (prefix override, mode, ghost, etc.)
  notes: {},    // jid -> [ {text, at} ]
  reminders: [],// [ {jid, text, at, chat} ]
};

function load() {
  try {
    if (fs.existsSync(FILE)) {
      const loaded = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      data = Object.assign(data, loaded);
    }
  } catch (e) {
    console.error('[db] load failed, starting fresh:', e.message);
  }
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
    } catch (e) {
      console.error('[db] save failed:', e.message);
    }
  }, 400);
}

function user(jid) {
  if (!data.users[jid]) {
    data.users[jid] = { name: '', xp: 0, level: 1, coins: 0, lastDaily: 0, lastWork: 0, banned: false };
    save();
  }
  return data.users[jid];
}

function group(jid) {
  if (!data.groups[jid]) {
    data.groups[jid] = { enabled: false, antilink: false, welcome: '', goodbye: '', warns: {} };
    save();
  }
  return data.groups[jid];
}

function setting(key, value) {
  if (value === undefined) return data.settings[key];
  data.settings[key] = value;
  save();
  return value;
}

load();

module.exports = { data, save, user, group, setting };
