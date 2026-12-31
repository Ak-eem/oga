// "Stalk" commands: pull a public profile + a few posts for a username.
const web = require('../../core/web');
const tiktok = require('../../core/tiktok');
const media = require('../../core/media');
const search = require('../../core/search');
const fs = require('fs');
const { execFile } = require('child_process');
const config = require('../../../config');

// tikwmapi.com is deliberately NOT in the default list: it does not resolve (Node reports
// "fetch failed"), and it is a separate key-based API with different paths (/user/...),
// not a tikwm.com mirror. Set TIKWM_BASE to override the list.
const BASES = (process.env.TIKWM_BASE || 'https://www.tikwm.com,https://tikwm.com').split(',').map((s) => s.trim()).filter(Boolean);
const TIKWM = BASES[0];
const HEADERS = {
  Referer: 'https://www.tikwm.com/',
  Origin: 'https://www.tikwm.com',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
};
const abs = (base, u) => (!u ? null : (u.startsWith('http') ? u : base + (u.startsWith('/') ? '' : '/') + u));
const fmt = (n) => {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
};
// Like fmt(), but never turns a missing count into 0.
const fmtOpt = (n) => (n === null || n === undefined || n === '' ? 'n/a' : fmt(n));
const hostOf = (base) => {
  try { return new URL(base).host; } catch (_) { return base; }
};

// TikTok handles cannot contain spaces, so "chioma naledi" is likely a display name whose
// handle is @chiomanaledi. Try spaces stripped, then spaces -> "_".
function handleCandidates(query) {
  const q = String(query || '').trim().replace(/^@+/, '').trim();
  if (!q) return [];
  const out = [q.replace(/\s+/g, ''), q.replace(/\s+/g, '_')];
  return [...new Set(out.filter(Boolean))];
}

// TikWM's free tier needs no key but allows about 1 request per second.
let tikwmQueue = Promise.resolve();
function tikwm(path) {
  const call = tikwmQueue.then(async () => {
    const errors = [];
    for (const base of BASES) {
      try { return await web.getJSON(base + path, { headers: HEADERS }); }
      catch (e) { errors.push(`${hostOf(base)}: ${e.message}`); }
    }
    throw new Error(errors.join('; '));
  });
  tikwmQueue = call.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1100)));
  return call;
}

// Last-resort profile lookup when every TikWM mirror is down.
function ytdlpProfile(user) {
  return new Promise((resolve, reject) => {
    const bin = (config && config.bin && config.bin.ytdlp) || process.env.YTDLP_PATH || 'yt-dlp';
    execFile(bin, ['--dump-single-json', '--no-warnings', '--playlist-end', '1', `https://www.tiktok.com/@${user}`], { maxBuffer: 1024 * 1024 * 64, timeout: 25000 }, (err, stdout, stderr) => {
      if (err) {
        // yt-dlp prints the real reason near the end of stderr/stdout — keep the tail.
        const tail = (s) => String(s || '').trim().replace(/\s+/g, ' ').slice(-200);
        const parts = [];
        if (tail(stderr)) parts.push(`stderr: ${tail(stderr)}`);
        if (tail(stdout)) parts.push(`stdout: ${tail(stdout)}`);
        const base = (err.message || 'yt-dlp failed').toString().trim();
        return reject(new Error(`${base}${parts.length ? ` (${parts.join(' | ')})` : ''}`));
      }
      try { resolve(JSON.parse(stdout)); } catch (_) { reject(new Error('yt-dlp returned invalid JSON')); }
    });
  });
}

// Recent videos come through our Cloudflare Worker (worker/tiktok-worker.mjs).
const TT_WORKER = (process.env.TT_WORKER_BASE || 'https://proud-union-6a16.akeemganikale10.workers.dev').replace(/\/+$/, '');

// A weak connection drops big downloads part-way, so every fetch gets a few
// goes with a growing pause, and the whole run has a time limit. Whatever
// arrives is sent; the rest is skipped rather than holding up the chat.
const VIDEO_TRIES = 3;
const VIDEO_TIMEOUT = 120000;
const VIDEO_BUDGET = 5 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function retry(label, fn) {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) {
      if (i >= VIDEO_TRIES) throw e;
      console.error(`[tiktokstalk] ${label} try ${i}: ${e.message}`);
      await sleep(1500 * i);
    }
  }
}

// Send up to 5 recent videos as plain video bubbles, in order. Returns how many.
async function sendRecentVideos(ctx, handle) {
  const url = `${TT_WORKER}/?handle=${encodeURIComponent(handle)}`;
  const j = await retry('list', () => web.getJSON(url, { timeout: 45000 }));
  const vids = ((j && j.videos) || []).filter((v) => v.src).slice(0, 5);
  const until = Date.now() + VIDEO_BUDGET;

  const load = async (v) => {
    try {
      const buf = await retry('download', () => web.getBuffer(v.src, { timeout: VIDEO_TIMEOUT }));
      return await media.playableVideo(buf);
    } catch (e) { console.error('[tiktokstalk] video gave up:', e.message); return null; }
  };

  let sent = 0;
  let next = vids.length ? load(vids[0]) : null;
  for (let i = 0; i < vids.length; i++) {
    const current = next;
    const more = i + 1 < vids.length && Date.now() < until;
    next = more ? load(vids[i + 1]) : null; // fetch the next while this one sends
    const file = await current;
    if (!file) continue;
    if (!media.sizeOk(file)) { try { fs.unlinkSync(file); } catch {} continue; }
    try {
      await ctx.sendFile(file, vids[i].play == null ? {} : { caption: `${fmt(vids[i].play)} views` });
      sent++;
    } catch (e) { console.error('[tiktokstalk] send:', e.message); }
    try { fs.unlinkSync(file); } catch {}
    if (!more && i + 1 < vids.length) { console.error('[tiktokstalk] out of time; sent', sent); break; }
  }
  return sent;
}

module.exports = [
  {
    name: 'tiktokstalk', aliases: ['ttstalk', 'tiktokprofile'], category: 'stalk',
    desc: 'TikTok profile picture with stats and bio, then recent videos',
    usage: 'tiktokstalk <username or name>  ·  tiktokstalk link <old> <now>',
    async run(ctx) {
      const query = String(ctx.body !== undefined ? ctx.body : (ctx.args || []).join(' ')).trim();
      const words = query.split(/\s+/).filter(Boolean);

      // "tiktokstalk link oldname newname" — teach it where someone went. No
      // search can find a small creator who renamed, but you know, so say once.
      if ((words[0] || '').toLowerCase() === 'link') {
        const [, from, to] = words;
        if (!from) return ctx.reply(`Tell me where someone went:\n${ctx.prefix}tiktokstalk link <old username> <username now>\n${ctx.prefix}tiktokstalk link <old username> forget`);
        if ((to || '').toLowerCase() === 'forget') {
          return ctx.reply(tiktok.dropAlias(from) ? `Forgotten. *@${from}* is just itself again.` : `Nothing stored for *@${from}*.`);
        }
        if (!to) return ctx.reply(`And who are they now?\n${ctx.prefix}tiktokstalk link ${from} <username now>`);
        const r = await tiktok.lookupProfile(String(to).replace(/^@+/, ''));
        if (r.status === 'notfound') return ctx.reply(`There is no *@${String(to).replace(/^@+/, '')}* on TikTok. Check the spelling.`);
        tiktok.setAlias(from, String(to).replace(/^@+/, ''));
        if (r.status === 'ok') tiktok.remember(r.profile);
        return ctx.reply(`Got it. *@${from}* now means *@${String(to).replace(/^@+/, '')}*${r.status === 'ok' && r.profile.nickname ? ` (${r.profile.nickname})` : ''}.`);
      }

      const candidates = handleCandidates(query);
      if (!candidates.length) return ctx.reply(`Give a TikTok username:\n${ctx.prefix}tiktokstalk khaby.lame`);
      await ctx.react('🔎');
      try {
        let profile;
        let viaYtdlp = false;
        let isPrivate = false;
        let formerly = null;
        const lookupErrors = [];
        let fetchFailed = false;

        // TikTok's own page first: full stats, and the only source that can say
        // for certain that a handle doesn't exist.
        const unsure = [];
        const isName = /\s/.test(query); // handles can't contain spaces

        // Someone told us where this handle's owner went: believe them over
        // whoever holds the old name now.
        const told = isName ? null : candidates.map((c) => [c, tiktok.aliasOf(c)]).find(([, to]) => to);
        if (told) {
          const r = await tiktok.lookupProfile(told[1]);
          if (r.status !== 'notfound') {
            profile = r.profile;
            isPrivate = r.status === 'private';
            formerly = told[0];
          }
        }

        for (const c of (isName || profile) ? [] : candidates) {
          try {
            const r = await tiktok.lookupProfile(c);
            if (r.status === 'notfound') continue;
            // Handle still exists, but is it still the person we knew? If a
            // stranger has taken it over, follow the original instead.
            const moved = await tiktok.findRenamed(c, r.profile.id);
            profile = moved || r.profile;
            isPrivate = moved ? moved.isPrivate : r.status === 'private';
            formerly = moved ? c : null;
            break;
          } catch (e0) {
            unsure.push(c);
            lookupErrors.push(`${c}: tiktok.com: ${e0.message}`);
          }
        }
        // A handle nobody holds now: if we knew it before, they renamed — go
        // and find where they went.
        for (const c of profile ? [] : candidates) {
          const moved = await tiktok.findRenamed(c);
          if (moved) { profile = moved; isPrivate = moved.isPrivate; formerly = c; break; }
        }

        // A name, or a handle that doesn't exist: look for the closest real profile.
        if (!profile && !unsure.length) {
          const { best, failed } = await tiktok.findProfiles(query);
          if (best) {
            profile = best;
            isPrivate = best.isPrivate;
          } else if (isName && failed) {
            unsure.push(...candidates);
          }
        }
        if (!profile && !unsure.length) {
          await ctx.react('❌');
          return ctx.reply(`No TikTok profile called *@${candidates.join('* or *@')}*. Check the spelling.`);
        }

        // Only handles TikTok gave no clear answer for go to the fallbacks.
        for (const c of profile ? [] : unsure) {
          try {
            const info = await tikwm(`/api/user/info?unique_id=${encodeURIComponent(c)}`);
            if (!info || info.code !== 0 || !info.data || !info.data.user) {
              console.error('[tiktokstalk-] info:', c, info && info.code, info && info.msg);
              lookupErrors.push(`${c}: no user (code ${info && info.code}${info && info.msg ? `, ${info.msg}` : ''})`);
              continue;
            }
            const u = info.data.user, s = info.data.stats || {};
            profile = {
              unique_id: u.uniqueId || c,
              nickname: u.nickname || '',
              verified: !!u.verified,
              follower_count: s.followerCount,
              following_count: s.followingCount,
              heart_count: s.heartCount || s.heart,
              video_count: s.videoCount,
              signature: u.signature || '',
              avatar: abs(TIKWM, u.avatarLarger || u.avatarMedium || u.avatarThumb),
            };
            break;
          } catch (e1) {
            fetchFailed = true;
            lookupErrors.push(`${c}: ${e1.message}`);
          }
        }
        if (!profile && !fetchFailed) {
          await ctx.react('❌');
          return ctx.reply(`Couldn't find *@${candidates.join('* / *@')}* on TikTok (or TikTok is rate-limiting). Try again or check the spelling.`);
        }
        if (!profile) {
          // Every TikWM base failed — fall back to yt-dlp, trying the same handle candidates.
          const ytdlpErrors = [];
          for (const c of unsure) {
            try {
              const j = await ytdlpProfile(c);
              // Without a follower count this is just the handle echoed back, not a profile.
              if (j.channel_follower_count == null) throw new Error('no profile stats');
              profile = {
                unique_id: c,
                nickname: j.uploader || j.title || j.channel || c,
                verified: false,
                follower_count: j.channel_follower_count ?? null,
                following_count: j.following_count ?? null,
                heart_count: j.like_count ?? null,
                video_count: j.video_count ?? j.playlist_count ?? null,
                signature: j.description || '',
                avatar: j.thumbnail || (j.thumbnails && j.thumbnails[0] && j.thumbnails[0].url) || null,
              };
              viaYtdlp = true;
              break;
            } catch (e2) {
              ytdlpErrors.push(`${c}: ${e2.message}`);
            }
          }
          if (!profile) throw new Error(`${lookupErrors.join('; ')}; yt-dlp: ${ytdlpErrors.join('; ')}`);
        }
        const p = profile;
        tiktok.remember(p);

        // A bare word like "amara" is as likely to be a person's name as a
        // username. We answered with the account literally called that — but
        // if it is a tiny unknown account, the user probably meant someone
        // else, so go and look for who, and say so rather than guess silently.
        let alsoFound = null;
        const bareWord = !isName && /^[a-z]{3,}$/i.test(query);
        const weak = !p.verified && (Number(p.follower_count) || 0) < 10000;
        if (bareWord && weak && !formerly) {
          try {
            const { best } = await tiktok.findProfiles(query);
            if (best && best.unique_id !== p.unique_id) alsoFound = best;
          } catch {}
        }

        const card =
          `🕵️ *TikTok — @${p.unique_id}*${p.verified ? ' ✔️' : ''}${viaYtdlp ? ' (via yt-dlp)' : ''}\n` +
          `${p.nickname ? `*${p.nickname}*\n` : ''}` +
          `${formerly ? `_(used to be @${formerly})_\n` : ''}` +
          `\n👥 Followers: *${fmtOpt(p.follower_count)}*` +
          `\n➡️ Following: *${fmtOpt(p.following_count)}*` +
          `\n❤️ Likes: *${fmtOpt(p.heart_count)}*` +
          `\n🎬 Videos: *${fmtOpt(p.video_count)}*` +
          `${isPrivate ? '\n🔒 Private account' : ''}` +
          `${p.signature ? `\n\n📝 ${p.signature}` : ''}` +
          `${alsoFound ? `\n\n🔎 _Meant someone else? There is also_ *@${alsoFound.unique_id}*`
            + `${alsoFound.nickname ? ` _(${alsoFound.nickname})_` : ''}`
            + `_, ${fmtOpt(alsoFound.follower_count)} followers._` : ''}`;

        let sentCard = false;
        if (p.avatar) {
          try { const buf = await web.getBuffer(p.avatar); await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card }); sentCard = true; } catch {}
        }
        if (!sentCard) await ctx.reply(card);

        if (!isPrivate && p.video_count !== 0) {
          let sent = 0;
          try { sent = await sendRecentVideos(ctx, p.unique_id); }
          catch (e) { console.error('[tiktokstalk] videos:', e.message); }
          if (!sent) await ctx.reply('_(Videos would not download — the connection dropped them. Try again.)_');
        }
        await ctx.react('✅');
      } catch (e) {
        console.error('[tiktokstalk-]', e.message);
        await ctx.react('❌');
        return ctx.reply('TikTok is not answering right now, so I could not check that profile. Try again shortly.');
      }
    },
  },
  {
    name: 'githubstalk', aliases: ['gitstalk', 'ghstalk'], category: 'stalk',
    desc: 'GitHub profile: repos, followers, bio',
    usage: 'githubstalk <username>',
    async run(ctx) {
      const typed = String(ctx.body || '').replace(/^@/, '').trim();
      if (!typed) return ctx.reply(`Give a GitHub username or name:\n${ctx.prefix}githubstalk Ak-eem`);
      await ctx.react('🔎');
      try {
        const get = (name) => web.getJSON(`https://api.github.com/users/${encodeURIComponent(name)}`, { headers: { Accept: 'application/vnd.github+json' } }).catch(() => null);
        // A name with spaces is never a username, so go straight to search.
        let u = /\s/.test(typed) ? null : await get(typed);
        if (!u || !u.login) {
          const found = await search.findUsername('github.com', typed);
          if (found) u = await get(found);
        }
        if (!u || !u.login) { await ctx.react('❌'); return ctx.reply(`No GitHub user called *${typed}*.`); }
        const card =
          `🐙 *GitHub — ${u.login}*\n` +
          `${u.name ? `*${u.name}*\n` : ''}` +
          `${u.bio ? `\n📝 ${u.bio}\n` : ''}` +
          `\n📦 Repos: *${u.public_repos}*` +
          `\n👥 Followers: *${fmt(u.followers)}*  ·  Following: *${fmt(u.following)}*` +
          `${u.location ? `\n📍 ${u.location}` : ''}` +
          `${u.company ? `\n🏢 ${u.company}` : ''}` +
          `${u.blog ? `\n🔗 ${u.blog}` : ''}` +
          `\n📅 Joined ${new Date(u.created_at).toLocaleDateString()}` +
          `\n\n${u.html_url}`;
        if (u.avatar_url) {
          try { const buf = await web.getBuffer(u.avatar_url); await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card }); await ctx.react('✅'); return; } catch {}
        }
        await ctx.reply(card); await ctx.react('✅');
      } catch (e) {
        await ctx.react('❌');
        return ctx.reply('GitHub lookup failed. Try again shortly.');
      }
    },
  },
  {
    name: 'wastalk', aliases: ['wacheck'], category: 'stalk',
    desc: "A WhatsApp user's picture + About", usage: 'wastalk @user  (or reply / a number)',
    async run(ctx) {
      let jid = ctx.mentions[0];
      if (!jid) { try { const q = await ctx.getQuoted(); if (q && q.author) jid = q.author; } catch {} }
      if (!jid && ctx.args[0]) jid = ctx.args[0].replace(/\D/g, '') + '@s.whatsapp.net';
      if (!jid) jid = ctx.sender;
      await ctx.react('🔎');
      let about = '';
      try { const s = await ctx.sock.fetchStatus(jid); about = (s && (s.status || (s[0] && s[0].status && s[0].status.status))) || ''; } catch {}
      const num = String(jid).split('@')[0];
      const card = `👤 *WhatsApp — +${num}*\n${about ? `\n📝 About: ${about}` : '\n_(no About set, or it is private)_'}`;
      let url = null;
      try { url = await ctx.sock.profilePictureUrl(jid, 'image'); } catch {}
      if (url) { try { const buf = await web.getBuffer(url); await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card, mentions: [jid] }); await ctx.react('✅'); return; } catch {} }
      await ctx.reply(card + '\n_(no profile picture, or it is private)_');
      await ctx.react('✅');
    },
  },
  {
    name: 'tgstalk', aliases: ['telegramstalk', 'tgcheck'], category: 'stalk',
    desc: 'A public Telegram profile/channel', usage: 'tgstalk <username>',
    async run(ctx) {
      const typed = String(ctx.body || '').replace(/^@/, '').replace(/^https?:\/\/t\.me\//, '').trim();
      if (!typed) return ctx.reply(`Give a Telegram username or name:\n${ctx.prefix}tgstalk durov`);
      await ctx.react('🔎');
      try {
        let user = typed;
        if (/\s/.test(typed)) user = (await search.findUsername('t.me', typed)) || typed;
        let html = await web.getText(`https://t.me/${encodeURIComponent(user)}`, { timeout: 15000 });
        if (!/og:title/.test(html)) {
          const found = await search.findUsername('t.me', typed);
          if (found && found !== user) { user = found; html = await web.getText(`https://t.me/${encodeURIComponent(user)}`, { timeout: 15000 }); }
        }
        const pick = (re) => { const m = html.match(re); return m ? m[1].replace(/&amp;/g, '&').replace(/&#039;/g, "'").trim() : ''; };
        const title = pick(/<meta property="og:title" content="([^"]+)"/i);
        const desc = pick(/<meta property="og:description" content="([^"]*)"/i);
        const img = pick(/<meta property="og:image" content="([^"]+)"/i);
        const extra = pick(/<div class="tgme_page_extra">([^<]+)<\/div>/i);
        if (!title) { await ctx.react('❌'); return ctx.reply(`No public Telegram profile for *@${user}*.`); }
        const card = `✅ *Telegram — @${user}*\n*${title}*\n${extra ? `\n${extra}` : ''}${desc ? `\n\n📝 ${desc}` : ''}\n\n🔗 https://t.me/${user}`;
        if (img) { try { const buf = await web.getBuffer(img); await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card }); await ctx.react('✅'); return; } catch {} }
        await ctx.reply(card); await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply('Telegram lookup failed.'); }
    },
  },
  {
    name: 'igstalk', aliases: ['instastalk', 'instagramstalk'], category: 'stalk',
    desc: 'A public Instagram profile', usage: 'igstalk <username>',
    async run(ctx) {
      const typed = String(ctx.body || '').replace(/^@/, '').trim();
      if (!typed) return ctx.reply(`Give an Instagram username or name:\n${ctx.prefix}igstalk natgeo`);
      await ctx.react('🔎');
      try {
        const get = (name) => web.getJSON(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(name)}`, { timeout: 12000, headers: { 'x-ig-app-id': '936619743392459' } }).catch(() => null);
        let d = /\s/.test(typed) ? null : await get(typed);
        if (!(d && d.data && d.data.user)) {
          const found = await search.findUsername('instagram.com', typed);
          if (found) d = await get(found);
        }
        const u = d && d.data && d.data.user;
        if (!u) throw new Error('no user');
        const card =
          `📸 *Instagram — @${u.username}*${u.is_verified ? ' ✅' : ''}\n${u.full_name ? `*${u.full_name}*\n` : ''}` +
          `\n👥 Followers: *${fmt(u.edge_followed_by && u.edge_followed_by.count)}*` +
          `\n➡️ Following: *${fmt(u.edge_follow && u.edge_follow.count)}*` +
          `\n🖼️ Posts: *${fmt(u.edge_owner_to_timeline_media && u.edge_owner_to_timeline_media.count)}*` +
          `${u.biography ? `\n\n📝 ${u.biography}` : ''}\n\n🔗 https://instagram.com/${u.username}`;
        const pic = u.profile_pic_url_hd || u.profile_pic_url;
        if (pic) { try { const buf = await web.getBuffer(pic); await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card }); await ctx.react('✅'); return; } catch {} }
        await ctx.reply(card); await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply(`Couldn't fetch *${typed}* — Instagram often blocks this without a logged-in token. Try again later.`); }
    },
  },
  {
    name: 'xstalk', aliases: ['twitterstalk', 'twstalk'], category: 'stalk',
    desc: 'A Twitter/X avatar + link', usage: 'xstalk <username>',
    async run(ctx) {
      const typed = String(ctx.body || '').replace(/^@/, '').trim();
      if (!typed) return ctx.reply(`Give an X/Twitter username or name:\n${ctx.prefix}xstalk nasa`);
      await ctx.react('🔎');
      let user = typed;
      if (/\s/.test(typed)) user = (await search.findUsername('x.com', typed)) || (await search.findUsername('twitter.com', typed)) || typed;
      const card = `🕵️ *Twitter/X — @${user}*\n🔗 https://x.com/${user}\n\n_(Full follower stats need a paid X API; here's the avatar + link.)_`;
      try {
        const buf = await web.getBuffer(`https://unavatar.io/twitter/${encodeURIComponent(user)}?fallback=false`, { timeout: 10000 });
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply(card); }
    },
  },
];
