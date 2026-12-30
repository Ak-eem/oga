// Who counts as an owner. One place, so the router, ctx and the PM blocker
// can't disagree.
//   permanent = the owner, the creator, the linked phone itself, .sudo users
//   temporary = someone who unlocked with .auth; expires on its own
const config = require('../../config');
const db = require('./db');

function isPermanentOwner(num, fromMe = false) {
  if (fromMe) return true;
  if (!num) return false;
  return num === config.owner || num === config.creator || (db.setting('sudo') || []).includes(num);
}

// Live .auth sessions: [{ ids: [number, lid], until }]
function sessions() {
  const now = Date.now();
  return (db.setting('authSessions') || []).filter((s) => s.until > now);
}

function isTempOwner(num) {
  return !!num && sessions().some((s) => s.ids.includes(num));
}

function isOwner(num, fromMe = false) {
  return isPermanentOwner(num, fromMe) || isTempOwner(num);
}

// One person can appear as a phone number in a DM and a hidden @lid in a group,
// so a session holds every id we know for them.
function grant(ids, ms) {
  const mine = [...new Set(ids.filter(Boolean))];
  const until = Date.now() + ms;
  const others = sessions().filter((s) => !s.ids.some((i) => mine.includes(i)));
  db.setting('authSessions', [...others, { ids: mine, until }]);
  return until;
}

// Returns true if there was a live session to end.
function revoke(num) {
  const live = sessions();
  const kept = live.filter((s) => !s.ids.includes(num));
  db.setting('authSessions', kept);
  return kept.length < live.length;
}

module.exports = { isPermanentOwner, isTempOwner, isOwner, sessions, grant, revoke };
