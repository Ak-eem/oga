function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
const games = new Map(); // chatId -> { type, ...state }

const TRIVIA = [
  { q: 'Capital of Nigeria?', a: 'abuja' },
  { q: 'How many continents are there?', a: '7' },
  { q: 'What year did Nigeria gain independence?', a: '1960' },
  { q: 'Largest planet in our solar system?', a: 'jupiter' },
  { q: 'What gas do plants breathe in?', a: 'carbon dioxide' },
];
const WORDS = ['crane', 'mango', 'bread', 'piano', 'ghost', 'flame', 'spice', 'crown'];

function tttBoard(b) {
  return `${b[0]}│${b[1]}│${b[2]}\n─┼─┼─\n${b[3]}│${b[4]}│${b[5]}\n─┼─┼─\n${b[6]}│${b[7]}│${b[8]}`;
}
function tttWin(b, p) {
  const L = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  return L.some((l) => l.every((i) => b[i] === p));
}

module.exports = [
  { name: 'coin', aliases: ['flip'], category: 'games', desc: 'Flip a coin', async run(ctx) { return ctx.reply('🪙 ' + pick(['Heads', 'Tails'])); } },
  { name: 'dice', aliases: ['roll'], category: 'games', desc: 'Roll a die', async run(ctx) { return ctx.reply('🎲 You rolled a *' + (1 + Math.floor(Math.random() * 6)) + '*'); } },
  { name: '8ball', category: 'games', desc: 'Ask the magic 8 ball', usage: '8ball will I blow?', async run(ctx) {
    if (!ctx.body) return ctx.reply('Ask a question.');
    return ctx.reply('🎱 ' + pick(['Yes.', 'No.', 'Definitely.', 'Not a chance.', 'Ask again later.', 'Most likely.', 'My sources say no.']));
  } },
  { name: 'rps', category: 'games', desc: 'Rock paper scissors', usage: 'rps rock', async run(ctx) {
    const you = (ctx.args[0] || '').toLowerCase();
    if (!['rock', 'paper', 'scissors'].includes(you)) return ctx.reply('rps rock | paper | scissors');
    const me = pick(['rock', 'paper', 'scissors']);
    const win = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
    const res = you === me ? "Draw!" : win[you] === me ? 'You win! 🎉' : 'I win 😎';
    return ctx.reply(`You: ${you}\nMe: ${me}\n${res}`);
  } },
  { name: 'guess', category: 'games', desc: 'Guess a number 1-100', usage: 'guess (then guess 50)', async run(ctx) {
    const g = games.get(ctx.chatId);
    const n = parseInt(ctx.args[0]);
    if (isNaN(n)) { games.set(ctx.chatId, { type: 'guess', num: 1 + Math.floor(Math.random() * 100), tries: 0 }); return ctx.reply('🔢 I picked 1–100. Guess with ' + ctx.prefix + 'guess <n>'); }
    if (!g || g.type !== 'guess') return ctx.reply('Start with ' + ctx.prefix + 'guess');
    g.tries++;
    if (n === g.num) { games.delete(ctx.chatId); return ctx.reply(`🎯 Correct in ${g.tries} tries!`); }
    return ctx.reply(n < g.num ? '⬆️ Higher' : '⬇️ Lower');
  } },
  { name: 'trivia', category: 'games', desc: 'Trivia question', usage: 'trivia (then answer <x>)', async run(ctx) {
    const t = pick(TRIVIA);
    games.set(ctx.chatId, { type: 'trivia', a: t.a });
    return ctx.reply(`🧠 ${t.q}\n\n_Reply ${ctx.prefix}answer <your answer>_`);
  } },
  { name: 'mathquiz', aliases: ['mq'], category: 'games', desc: 'Quick maths', usage: 'mathquiz (then answer <n>)', async run(ctx) {
    const a = 2 + Math.floor(Math.random() * 20), b = 2 + Math.floor(Math.random() * 20);
    const op = pick(['+', '-', '*']);
    const ans = op === '+' ? a + b : op === '-' ? a - b : a * b;
    games.set(ctx.chatId, { type: 'trivia', a: String(ans) });
    return ctx.reply(`➗ ${a} ${op} ${b} = ?\n_Reply ${ctx.prefix}answer <n>_`);
  } },
  { name: 'answer', aliases: ['ans'], category: 'games', desc: 'Answer the current trivia/math', async run(ctx) {
    const g = games.get(ctx.chatId);
    if (!g || g.type !== 'trivia') return ctx.reply('No question running. Start ' + ctx.prefix + 'trivia or ' + ctx.prefix + 'mathquiz');
    const ok = ctx.body.trim().toLowerCase() === g.a.toLowerCase();
    games.delete(ctx.chatId);
    return ctx.reply(ok ? '✅ Correct!' : `❌ Nope. The answer was *${g.a}*.`);
  } },
  { name: 'hangman', aliases: ['hang'], category: 'games', desc: 'Hangman', usage: 'hangman (then hang <letter>)', async run(ctx) {
    const g = games.get(ctx.chatId);
    const letter = (ctx.args[0] || '').toLowerCase();
    if (!letter) {
      const word = pick(WORDS);
      games.set(ctx.chatId, { type: 'hangman', word, guessed: [], misses: 0 });
      return ctx.reply(`🪢 Hangman!\n${'_ '.repeat(word.length)}\nGuess letters with ${ctx.prefix}hang <letter> (6 misses allowed)`);
    }
    if (!g || g.type !== 'hangman') return ctx.reply('Start with ' + ctx.prefix + 'hangman');
    if (!/^[a-z]$/.test(letter)) return ctx.reply('One letter please.');
    if (g.guessed.includes(letter)) return ctx.reply('Already tried that.');
    g.guessed.push(letter);
    if (!g.word.includes(letter)) g.misses++;
    const shown = g.word.split('').map((c) => g.guessed.includes(c) ? c : '_').join(' ');
    if (!shown.includes('_')) { games.delete(ctx.chatId); return ctx.reply(`${shown}\n🎉 You got it!`); }
    if (g.misses >= 6) { games.delete(ctx.chatId); return ctx.reply(`💀 Out of guesses. Word was *${g.word}*.`); }
    return ctx.reply(`${shown}\nMisses: ${g.misses}/6  Tried: ${g.guessed.join(' ')}`);
  } },
  { name: 'ttt', aliases: ['tictactoe'], category: 'games', desc: 'Tic-tac-toe vs bot', usage: 'ttt (then ttt <1-9>)', async run(ctx) {
    let g = games.get(ctx.chatId);
    const pos = parseInt(ctx.args[0]);
    if (isNaN(pos)) { g = { type: 'ttt', b: ['1','2','3','4','5','6','7','8','9'] }; games.set(ctx.chatId, g); return ctx.reply('❎⭕ You are ❌. Play with ' + ctx.prefix + 'ttt <1-9>\n\n' + tttBoard(g.b)); }
    if (!g || g.type !== 'ttt') return ctx.reply('Start with ' + ctx.prefix + 'ttt');
    const i = pos - 1;
    if (i < 0 || i > 8 || ['X','O'].includes(g.b[i])) return ctx.reply('Pick an empty 1–9.');
    g.b[i] = 'X';
    if (tttWin(g.b, 'X')) { games.delete(ctx.chatId); return ctx.reply(tttBoard(g.b) + '\n\n🎉 You win!'); }
    const free = g.b.map((v, idx) => (['X','O'].includes(v) ? null : idx)).filter((v) => v !== null);
    if (!free.length) { games.delete(ctx.chatId); return ctx.reply(tttBoard(g.b) + '\n\nDraw!'); }
    g.b[pick(free)] = 'O';
    if (tttWin(g.b, 'O')) { games.delete(ctx.chatId); return ctx.reply(tttBoard(g.b) + '\n\n😎 I win!'); }
    return ctx.reply(tttBoard(g.b));
  } },
];
