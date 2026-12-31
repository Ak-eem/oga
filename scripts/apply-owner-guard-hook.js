// One-shot helper used by .github/workflows/owner-guard-hook.yml to wire the
// owner safety net into startup + connection open on fix/owner-guard-hook.
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const write = (p, s) => fs.writeFileSync(path.join(ROOT, p), s);
function patch(file, edits) {
  let s = read(file);
  for (const [from, to] of edits) {
    if (s.includes(to)) continue;
    s = s.replace(from, to);
    if (!s.includes(to)) throw new Error('patch anchor not found in ' + file + ': ' + from.slice(0, 80));
  }
  write(file, s);
}
patch('src/index.js', [
  [
    "const access = require('./core/access');",
    "const access = require('./core/access');\nconst ownerGuard = require('./core/ownerGuard');",
  ],
  [
    "for (const id of ids) manager.add(id);\nPromise.all(manager.list().map((b) => b.start())).catch((e) => console.error('[oga] start error', e));",
    "for (const id of ids) manager.add(id);\nPromise.all(manager.list().map((b) => b.start())).catch((e) => console.error('[oga] start error', e));\n\n// Safety net: re-check every 10 min in case the owner ends up blocked.\nownerGuard.startWatch(() => manager.list());",
  ],
]);
patch('src/core/bot.js', [
  [
    "const db = require('./db');",
    "const db = require('./db');\nconst ownerGuard = require('./ownerGuard');",
  ],
  [
    "      if (this.ghost) this._applyGhost();\n      if (this.onReady) this.onReady(this);",
    "      if (this.ghost) this._applyGhost();\n      ownerGuard.guardBot(this).catch(() => {});\n      if (this.onReady) this.onReady(this);",
  ],
]);
console.log('owner guard hook applied: src/index.js, src/core/bot.js');
