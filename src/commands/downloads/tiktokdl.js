// .ttdl — download an account's videos and send them as video bubbles.
//
// Two jobs the bot cannot do on its own:
//  - listing every video: yt-dlp reads the profile and gives us the ids
//  - fetching each file: this line is blocked by TikTok's CDN ("your IP address
//    is blocked"), so the bytes come through our Cloudflare Worker instead
//
// Owner only: this is the one command where a single message can fire off
// dozens of media sends, which is the surest way to get the number banned.
// Still one run at a time, and a big account has to be confirmed first.
const fs = require('fs');
const { execFile } = require('child_process');
const config = require('../../../config');
const web = require('../../core/web');
const media = require('../../core/media');
const tiktok = require('../../core/tiktok');

const WORKER = (process.env.TT_WORKER_BASE || 'https://proud-union-6a16.akeemganikale10.workers.dev').replace(/\/+$/, '');
const CONFIRM_OVER = 20;      // more than this and we ask first
const TRIES = 3;              // per video, for a connection that drops
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const jobs = new Map();    // botId -> { handle, ids, sent, stop, who } — one at a time
const pending = new Map(); // botId:sender -> { handle, ids } — waiting on a confirm

// Every video id on a profile, newest first. yt-dlp only reads the listing
// here, which this line is still allowed to do.
function listVideoIds(handle, limit) {
  return new Promise((resolve, reject) => {
    const bin = (config.bin && config.bin.ytdlp) || 'yt-dlp';
    const args = ['--flat-playlist', '--no-warnings', '--print', '%(id)s'];
    if (limit) args.push('--playlist-end', String(limit));
    args.push(`https://www.tiktok.com/@${handle}`);
    execFile(bin, args, { maxBuffer: 64 * 1024 * 1024, timeout: 180000 }, (err, stdout, stderr) => {
      const ids = String(stdout || '').split(/\r?\n/).map((s) => s.trim()).filter((s) => /^\d{5,}$/.test(s));
      if (!ids.length) return reject(new Error(String(stderr || err || 'no videos found').trim().slice(-200)));
      resolve(ids);
    });
  });
}

async function fetchVideo(id) {
  for (let i = 1; ; i++) {
    try { return await web.getBuffer(`${WORKER}/?video=${encodeURIComponent(id)}&dl=1`, { timeout: 180000 }); }
    catch (e) {
      if (i >= TRIES) throw e;
      await sleep(2000 * i);
    }
  }
}

// Send them one by one, oldest of the batch first, reporting as it goes.
async function run(ctx, handle, ids, asBubbles) {
  const job = { handle, ids, sent: 0, stop: false, who: ctx.senderName };
  jobs.set(ctx.bot.id, job);
  await ctx.reply(
    `⬇️ Downloading *${ids.length}* video${ids.length === 1 ? '' : 's'} from *@${handle}*.\n`
    + (asBubbles
      ? '_Sent as videos — WhatsApp will re-compress them._\n'
      : '_Sent as files, so WhatsApp cannot re-compress them. Tap to save or play._\n')
    + `They arrive one at a time. Stop any time with ${ctx.prefix}ttdl stop`);

  let failed = 0;
  for (let i = 0; i < ids.length && !job.stop; i++) {
    let file = null;
    try {
      const buf = await fetchVideo(ids[i]);
      // Only re-encodes when the file isn't H.264 already, so quality is kept.
      file = await media.playableVideo(buf);
      if (!media.sizeOk(file)) throw new Error(`${media.sizeMB(file)}MB — over the limit`);
      await ctx.sendFile(file, {
        caption: `@${handle} · ${i + 1}/${ids.length}`,
        asDocument: !asBubbles,
        filename: `${handle}-${String(i + 1).padStart(3, '0')}.mp4`,
      });
      job.sent++;
    } catch (e) {
      failed++;
      console.error('[ttdl]', ids[i], e.message);
    }
    if (file) { try { fs.unlinkSync(file); } catch {} }
    if ((i + 1) % 25 === 0 && !job.stop && i + 1 < ids.length) {
      await ctx.reply(`📦 ${job.sent} sent, ${i + 1} of ${ids.length} done…`);
    }
  }

  jobs.delete(ctx.bot.id);
  const how = job.stop ? 'Stopped' : 'Done';
  return ctx.reply(`✅ ${how}: *${job.sent}* video${job.sent === 1 ? '' : 's'} from *@${handle}* sent${failed ? `, ${failed} could not be downloaded` : ''}.`);
}

module.exports = [
  {
    name: 'ttdl', aliases: ['tiktokdl', 'ttdownload'], category: 'downloads', ownerOnly: true,
    desc: "Download an account's TikTok videos as files, at full quality (add 'video' for playable bubbles)",
    usage: 'ttdl <username or name> [how many | all] [video]  ·  ttdl confirm  ·  ttdl stop',
    async run(ctx) {
      const lock = ctx.bot.id;                       // one download at a time
      const key = `${ctx.bot.id}:${ctx.sender}`;     // but your confirm is yours
      const first = (ctx.args[0] || '').toLowerCase();

      if (first === 'stop' || first === 'cancel') {
        const job = jobs.get(lock);
        pending.delete(key);
        if (!job) return ctx.reply('Nothing is downloading.');
        job.stop = true;
        return ctx.reply('🛑 Stopping after this one…');
      }

      if (first === 'confirm') {
        const p = pending.get(key);
        if (!p) return ctx.reply(`Nothing waiting for you. Start with ${ctx.prefix}ttdl <username>`);
        pending.delete(key);
        if (jobs.has(lock)) return ctx.reply(`Busy with *@${jobs.get(lock).handle}* right now. Try again when it finishes.`);
        return run(ctx, p.handle, p.ids, p.asBubbles);
      }

      if (jobs.has(lock)) {
        const job = jobs.get(lock);
        return ctx.reply(`Already downloading *@${job.handle}* for ${job.who} (${job.sent}/${job.ids.length}). ${ctx.prefix}ttdl stop to end it.`);
      }

      // Last word may be a count: ".ttdl chioma naledi 50" or "... all".
      const words = String(ctx.body || '').trim().split(/\s+/).filter(Boolean);

      // "video" anywhere in the request means playable bubbles instead of files.
      let asBubbles = false;
      for (let i = words.length - 1; i >= 0; i--) {
        if (/^(video|videos|bubble|bubbles)$/i.test(words[i])) { asBubbles = true; words.splice(i, 1); }
      }

      let limit = null;
      if (words.length > 1) {
        const last = words[words.length - 1].toLowerCase();
        if (last === 'all') { words.pop(); }
        else if (/^\d+$/.test(last)) { limit = Math.max(1, Number(last)); words.pop(); }
      }
      const query = words.join(' ').replace(/^@+/, '').trim();
      if (!query) return ctx.reply(`Whose videos?\n${ctx.prefix}ttdl khaby.lame\n${ctx.prefix}ttdl chioma naledi 20`);

      await ctx.react('🔎');
      let handle = query;
      try {
        // A name, or a username that may be wrong: find the real account first.
        if (/\s/.test(query) || (await tiktok.lookupProfile(query)).status === 'notfound') {
          const { best } = await tiktok.findProfiles(query);
          if (!best) { await ctx.react('❌'); return ctx.reply(`No TikTok account found for *${query}*.`); }
          handle = best.unique_id;
        }
      } catch { /* TikTok wouldn't answer — try the handle as typed */ }

      let ids;
      try { ids = await listVideoIds(handle, limit); }
      catch (e) {
        console.error('[ttdl] list:', e.message);
        await ctx.react('❌');
        return ctx.reply(`Couldn't read *@${handle}*'s video list. The account may be private or empty.`);
      }

      if (ids.length > CONFIRM_OVER) {
        pending.set(key, { handle, ids, asBubbles });
        const mins = Math.round((ids.length * 25) / 60);
        return ctx.reply(
          `📥 *@${handle}* has *${ids.length}* videos.\n`
          + `That is roughly *${mins} minutes* on this connection, sent one at a time.\n\n`
          + `⚠️ Sending this many files in a row is the main way a WhatsApp number gets banned.\n`
          + `For fewer, try ${ctx.prefix}ttdl ${handle} 20\n\n`
          + `✅ Start: *${ctx.prefix}ttdl confirm*\n❌ Drop it: *${ctx.prefix}ttdl cancel*`);
      }
      return run(ctx, handle, ids, asBubbles);
    },
  },
];
