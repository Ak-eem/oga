// Runs every command once with sample input and reports which throw.
// Network/media commands are given no args, so they take their safe
// "usage hint" path instead of hitting the network.
//   npm run check
process.env.OGA_CHECK = '1'; // lets always-mutating commands no-op during the sweep
const { loadCommands } = require('./core/loader');
const { makeBot, makeCtx } = require('./fakectx');

const SAMPLE = {
  calc: '2+2', base64: 'enc hello', color: '#ff6600', password: '12',
  rps: 'rock', '8ball': 'will I win', guess: '', ttt: '', hangman: '',
  slots: '10', coinflip: 'heads 10', mode: '', setprefix: '', ghost: '',
  bot: '', remind: '', note: 'test note',
};

(async () => {
  const registry = loadCommands();
  const bot = makeBot(registry);
  if (registry.errors.length) { console.log('LOAD ERRORS:\n  ' + registry.errors.join('\n  ')); }

  let ok = 0; const fails = [];
  const quiet = () => {}; // swallow BOT> output during the sweep

  for (const cmd of registry.commands.values()) {
    const body = SAMPLE[cmd.name] !== undefined ? SAMPLE[cmd.name] : '';
    const ctx = makeCtx(bot, {
      body, command: cmd.name,
      isGroup: !!cmd.groupOnly, isOwner: true, isAdmin: true, log: quiet,
    });
    try {
      await Promise.race([
        cmd.run(ctx),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
      ]);
      ok++;
    } catch (e) {
      // Network failures are not code bugs; flag them separately.
      const net = /fetch|network|ENOTFOUND|getaddrinfo|HTTP|timeout/i.test(e.message);
      fails.push(`${cmd.category}/${cmd.name}: ${e.message}${net ? ' (needs network/live input)' : ''}`);
    }
  }

  console.log(`\nChecked ${registry.commands.size} commands: ${ok} ran clean, ${fails.length} flagged.`);
  if (fails.length) console.log('Flagged:\n  ' + fails.join('\n  '));
  process.exit(0);
})();
