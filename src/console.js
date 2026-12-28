// Local test console. Type commands against a fake chat, no WhatsApp needed.
//   npm run console
// Then type:  .menu   .ping   .calc 2+2   etc.
// Toggles:  /group  /dm  /owner  /member
const readline = require('readline');
const { loadCommands, resolve } = require('./core/loader');
const { makeBot, makeCtx } = require('./fakectx');
const config = require('../config');

const registry = loadCommands();
const bot = makeBot(registry);
if (registry.errors.length) console.log('Load errors:\n  ' + registry.errors.join('\n  '));
console.log(`Loaded ${registry.commands.size} commands. Prefix "${config.prefix}". Type ${config.prefix}menu. Ctrl+C to quit.`);

const mode = { isGroup: false, isOwner: true };
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
rl.prompt();

rl.on('line', async (line) => {
  line = line.trim();
  if (line === '/group') { mode.isGroup = true; console.log('(group mode)'); return rl.prompt(); }
  if (line === '/dm') { mode.isGroup = false; console.log('(dm mode)'); return rl.prompt(); }
  if (line === '/owner') { mode.isOwner = true; console.log('(you are owner)'); return rl.prompt(); }
  if (line === '/member') { mode.isOwner = false; console.log('(you are a normal member)'); return rl.prompt(); }
  const prefix = config.prefix;
  if (!line.startsWith(prefix)) { console.log(`(prefix with "${prefix}")`); return rl.prompt(); }
  const without = line.slice(prefix.length).trim();
  const name = without.split(/\s+/)[0].toLowerCase();
  const body = without.slice(name.length).trim();
  const cmd = resolve(registry, name);
  if (!cmd) { console.log('Unknown command.'); return rl.prompt(); }
  if (cmd.ownerOnly && !mode.isOwner) { console.log('(owner only)'); return rl.prompt(); }
  if (cmd.groupOnly && !mode.isGroup) { console.log('(groups only — type /group)'); return rl.prompt(); }
  const ctx = makeCtx(bot, { body, command: name, isGroup: mode.isGroup, isOwner: mode.isOwner });
  try { await cmd.run(ctx); } catch (e) { console.log('  ERROR:', e.message); }
  rl.prompt();
});
