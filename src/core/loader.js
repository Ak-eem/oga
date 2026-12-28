// Loads every command file under src/commands/<category>/<name>.js
// Each file exports: { name, aliases?, category, desc, usage?, cooldown?,
//   groupOnly?, adminOnly?, ownerOnly?, run(ctx) }
const fs = require('fs');
const path = require('path');

const COMMANDS_DIR = path.join(__dirname, '..', 'commands');

function loadCommands() {
  const commands = new Map(); // name -> command
  const aliases = new Map();  // alias -> name
  const byCategory = {};      // category -> [command]
  const errors = [];

  for (const category of fs.readdirSync(COMMANDS_DIR)) {
    const dir = path.join(COMMANDS_DIR, category);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.js')) continue;
      const full = path.join(dir, file);
      try {
        delete require.cache[require.resolve(full)];
        const loaded = require(full);
        const list = Array.isArray(loaded) ? loaded : [loaded];
        for (const cmd of list) {
          if (!cmd || !cmd.name || typeof cmd.run !== 'function') {
            errors.push(`${category}/${file}: missing name or run()`);
            continue;
          }
          cmd.category = cmd.category || category;
          commands.set(cmd.name, cmd);
          (byCategory[cmd.category] = byCategory[cmd.category] || []).push(cmd);
          for (const a of cmd.aliases || []) aliases.set(a, cmd.name);
        }
      } catch (e) {
        errors.push(`${category}/${file}: ${e.message}`);
      }
    }
  }

  return { commands, aliases, byCategory, errors };
}

function resolve(reg, token) {
  const key = (token || '').toLowerCase();
  if (reg.commands.has(key)) return reg.commands.get(key);
  if (reg.aliases.has(key)) return reg.commands.get(reg.aliases.get(key));
  return null;
}

module.exports = { loadCommands, resolve };
