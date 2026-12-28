// Auto-restart wrapper. Run the bot with this (npm run start:managed) and the
// .restart command can actually bring it back: the bot exits with code 42 to
// ask for a relaunch; any other exit code stops for good.
const { spawn } = require('child_process');
const path = require('path');

const ENTRY = path.join(__dirname, 'index.js');

function launch() {
  const child = spawn(process.execPath, [ENTRY], {
    stdio: 'inherit',
    env: { ...process.env, OGA_MANAGED: '1' },
  });
  child.on('exit', (code) => {
    if (code === 42) { console.log('\n[run] restart requested — relaunching…\n'); return launch(); }
    process.exit(code || 0);
  });
}

launch();
