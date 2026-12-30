// "Stalk" commands: pull a public profile + a few posts for a username.
const web = require('../../core/web');
const tiktok = require('../../core/tiktok');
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

module.exports = [
  {
    name: 'tiktokstalk', aliases: ['ttstalk', 'tiktokprofile'], category: 'stalk',
    desc: 'TikTok profile: followers, following, likes, bio + a few videos',
    usage: 'tiktokstalk <username>',
    async run(ctx) {
      const query = String(ctx.body !== undefined ? ctx.body : (ctx.args || []).join(' ')).trim();
      const candidates = handleCandidates(query);
      if (!candidates.length) return ctx.reply(`Give a TikTok username:\n${ctx.prefix}tiktokstalk khaby.lame`);
      await ctx.react('🔎');
      try {
        let profile;
        let viaYtdlp = false;
        let user = candidates[0];
        let isPrivate = false;
        const lookupErrors = [];
        let fetchFailed = false;

        // TikTok's own page first: full stats, and the only source that can say
        // for certain that a handle doesn't exist.
        const unsure = [];
        for (const c of candidates) {
          try {
            const known = ctx.ttResolved; // already fetched by the name search
            const r = known ? { status: known.isPrivate ? 'private' : 'ok', profile: known } : await tiktok.lookupProfile(c);
            if (r.status === 'notfound') continue;
            user = c;
            profile = r.profile;
            isPrivate = r.status === 'private';
            break;
          } catch (e0) {
            unsure.push(c);
            lookupErrors.push(`${c}: tiktok.com: ${e0.message}`);
          }
        }
        if (!profile && !unsure.length) {
          // Misspelled? Go to the closest real profile, if one is close enough.
          if (!ctx.ttResolved) {
            const { matches } = await tiktok.findProfiles(query);
            const best = matches.find((p) => p.match >= 0.6);
            if (best) {
              await ctx.reply(`No *@${candidates[0]}* on TikTok. Closest match: *@${best.unique_id}*`);
              return module.exports.find((c) => c.name === 'tiktokstalk').run({ ...ctx, body: best.unique_id, ttResolved: best });
            }
          }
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
            user = c;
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
              user = c;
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
        const card =
          `🕵️ *TikTok — @${p.unique_id}*${p.verified ? ' ✔️' : ''}${viaYtdlp ? ' (via yt-dlp)' : ''}\n` +
          `${p.nickname ? `*${p.nickname}*\n` : ''}` +
          `\n👥 Followers: *${fmtOpt(p.follower_count)}*` +
          `\n➡️ Following: *${fmtOpt(p.following_count)}*` +
          `\n❤️ Likes: *${fmtOpt(p.heart_count)}*` +
          `\n🎬 Videos: *${fmtOpt(p.video_count)}*` +
          `${isPrivate ? '\n🔒 Private account' : ''}` +
          `${p.signature ? `\n\n📝 ${p.signature}` : ''}` +
          `\n\n🔗 https://tiktok.com/@${p.unique_id}`;

        let sentCard = false;
        if (p.avatar) {
          try { const buf = await web.getBuffer(p.avatar); await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card }); sentCard = true; } catch {}
        }
        if (!sentCard) await ctx.reply(card);

        if (isPrivate || p.video_count === 0) { await ctx.react('✅'); return; } // nothing to pull

        // a few recent videos (best-effort, size-capped)
        try {
          const posts = await tikwm(`/api/user/posts?unique_id=${encodeURIComponent(user)}&count=6`);
          const vids = (posts && posts.data && posts.data.videos) || [];
          let sent = 0;
          for (const v of vids) {
            if (sent >= 3) break;
            const url = abs(TIKWM, v.play || v.wmplay);
            if (!url) continue;
            try {
              const buf = await web.getBuffer(url, { timeout: 30000 });
              if (buf.length > 45 * 1024 * 1024) continue; // skip oversize
              const cap = `🎬 ${v.title ? v.title.slice(0, 80) : 'video'}\n▸ ${fmt(v.play_count)} plays · ❤️ ${fmt(v.digg_count)}`;
              await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'video/mp4', filename: 'tiktok.mp4' }, { caption: cap });
              sent++;
            } catch {}
          }
          if (!sent) console.error('[tiktokstalk-] no videos:', posts && posts.code, posts && posts.msg);
          if (!sent) await ctx.reply('_(Profile loaded, but I couldn\'t pull videos right now.)_');
        } catch (e) {
          console.error('[tiktokstalk] posts:', e.message);
          await ctx.reply('_(Profile loaded, but I couldn\'t pull videos right now.)_');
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
      const user = (ctx.args[0] || '').replace(/^@/, '').trim();
      if (!user) return ctx.reply(`Give a GitHub username:\n${ctx.prefix}githubstalk Ak-eem`);
      await ctx.react('🔎');
      try {
        const u = await web.getJSON(`https://api.github.com/users/${encodeURIComponent(user)}`, { headers: { Accept: 'application/vnd.github+json' } });
        if (!u || !u.login) { await ctx.react('❌'); return ctx.reply(`No GitHub user called *${user}*.`); }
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
      const user = (ctx.args[0] || '').replace(/^@/, '').replace(/^https?:\/\/t\.me\//, '').trim();
      if (!user) return ctx.reply(`Give a Telegram username:\n${ctx.prefix}tgstalk durov`);
      await ctx.react('🔎');
      try {
        const html = await web.getText(`https://t.me/${encodeURIComponent(user)}`, { timeout: 15000 });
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
      const user = (ctx.args[0] || '').replace(/^@/, '').trim();
      if (!user) return ctx.reply(`Give an Instagram username:\n${ctx.prefix}igstalk natgeo`);
      await ctx.react('🔎');
      try {
        const d = await web.getJSON(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(user)}`, { timeout: 12000, headers: { 'x-ig-app-id': '936619743392459' } });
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
      } catch { await ctx.react('❌'); return ctx.reply(`Couldn't fetch *@${user}* — Instagram often blocks this without a logged-in token. Try again later.`); }
    },
  },
  {
    name: 'xstalk', aliases: ['twitterstalk', 'twstalk'], category: 'stalk',
    desc: 'A Twitter/X avatar + link', usage: 'xstalk <username>',
    async run(ctx) {
      const user = (ctx.args[0] || '').replace(/^@/, '').trim();
      if (!user) return ctx.reply(`Give an X/Twitter username:\n${ctx.prefix}xstalk nasa`);
      await ctx.react('🔎');
      const card = `🕵️ *Twitter/X — @${user}*\n🔗 https://x.com/${user}\n\n_(Full follower stats need a paid X API; here's the avatar + link.)_`;
      try {
        const buf = await web.getBuffer(`https://unavatar.io/twitter/${encodeURIComponent(user)}?fallback=false`, { timeout: 10000 });
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply(card); }
    },
  },
];

/* tiktokstalk-worker-v1 */
(function () {
  try {
    const web = require('../../core/web');
    const tiktok = require('../../core/tiktok');
    const BASE = (process.env.TT_WORKER_BASE || 'https://proud-union-6a16.akeemganikale10.workers.dev').replace(/\/+$/, '');
    const list = Array.isArray(module.exports) ? module.exports : [module.exports];
    const cmd = list.find((c) => c && c.name === 'tiktokstalk');
    if (!cmd || typeof cmd.run !== 'function' || cmd.__workerWrapped) return;
    const origRun = cmd.run;
    cmd.__workerWrapped = true;
    const num = (n) => {
      if (n === null || n === undefined || n === '') return null;
      n = Number(n);
      if (!isFinite(n)) return null;
      if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
      if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
      if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
      return String(n);
    };
    cmd.run = async function (ctx) {
      let raw = String(ctx.body !== undefined ? ctx.body : (ctx.args || []).join(' ')).trim().replace(/^@+/, '').trim();
      // A space means it's a name, not a handle: find the person first.
      if (/\s/.test(raw)) {
        await ctx.react('🔎');
        const { matches, failed } = await tiktok.findProfiles(raw);
        if (matches.length) {
          const others = matches.slice(1, 4).map((p) => '@' + p.unique_id);
          if (others.length) await ctx.reply(`Going with *@${matches[0].unique_id}*. Not them? Try: ${others.join(', ')}`);
          raw = matches[0].unique_id;
          ctx = { ...ctx, body: raw, ttResolved: matches[0] };
        } else if (!failed) {
          await ctx.react('❌');
          return ctx.reply(`No TikTok profile found for *${raw}*. If you know the exact username, try that.`);
        }
      }
      if (raw) {
        for (const c of /\s/.test(raw) ? [] : [raw]) {
          try {
            const j = await web.getJSON(`${BASE}/?handle=${encodeURIComponent(c)}`, { timeout: 15000 });
            if (j && j.ok === true && (j.nickname || j.followers || j.videosCount)) {
              const lines = [];
              lines.push(`*TikTok — @${j.handle || c}*`);
              if (j.nickname) lines.push(`Name: ${j.nickname}`);
              const f = num(j.followers);
              if (f !== null) lines.push(`Followers: ${f}`);
              const vc = num(j.videosCount);
              if (vc !== null) lines.push(`Videos: ${vc}`);
              const vids = Array.isArray(j.videos) ? j.videos : [];
              if (vids.length) {
                lines.push('');
                lines.push('Recent videos:');
                vids.slice(0, 5).forEach((v, i) => {
                  const d = String(v.desc || '').replace(/\s+/g, ' ').trim().slice(0, 60) || '(no caption)';
                  const bits = [];
                  const p = num(v.play); if (p !== null) bits.push(`${p} views`);
                  const l = num(v.likes); if (l !== null) bits.push(`${l} likes`);
                  lines.push(`${i + 1}. ${d}${bits.length ? ' — ' + bits.join(' — ') : ''}`);
                  if (v.url) lines.push(`   ${v.url}`);
                });
              }
              await ctx.reply(lines.join('\n'));
              if (typeof ctx.react === 'function') { try { await ctx.react('✅'); } catch (e) {} }

              try {
                const os = require('os');
                const fs = require('fs');
                const path = require('path');
                const { execFile } = require('child_process');
                let ff = 'ffmpeg';
                try { ff = require('../../../config').bin.ffmpeg || 'ffmpeg'; } catch (e0) {}
                let sent = 0;
                for (const v of vids.slice(0, 5)) {
                  if (!v || !v.src) continue;
                  try {
                    const buf = await web.getBuffer(v.src);
                    if (!buf || !buf.length) continue;
                    const base = path.join(os.tmpdir(), 'tt-' + Date.now() + '-' + sent);
                    const raw = base + '.mp4';
                    const out = base + '-h264.mp4';
                    fs.writeFileSync(raw, buf);
                    let send = raw;
                    try {
                      const args = ['-y', '-i', raw, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out];
                      await new Promise((res, rej) => execFile(ff, args, { timeout: 180000 }, (e) => e ? rej(e) : res()));
                      send = out;
                    } catch (e1) { console.error('[tiktokstalk-ff]', String(e1)); }
                    const cap = '@' + (j.handle || 'tiktok') + (v.play ? '  ' + num(v.play) + ' views' : '');
                    await ctx.sendFile(send, { caption: cap });
                    try { fs.unlinkSync(raw); } catch (e2) {}
                    try { fs.unlinkSync(out); } catch (e2) {}
                    sent++;
                  } catch (e3) {
                    console.error('[tiktokstalk-video]', String(e3));
                  }
                }
              } catch (e4) {
                console.error('[tiktokstalk-video] outer', String(e4));
              }
              return;
            }
          } catch (e) {
            console.error('[tiktokstalk-worker]', c, e && e.message ? e.message : e);
          }
        }
      }
      return origRun(ctx);
    };
  } catch (e) {
    console.error('[tiktokstalk-worker] patch failed', e);
  }
})();

