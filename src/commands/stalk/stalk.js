// "Stalk" commands: pull a public profile + a few posts for a username.
const web = require('../../core/web');

const BASES = (process.env.TIKWM_BASE || 'https://www.tikwm.com,https://tikwm.com').split(',').map((s) => s.trim());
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

// TikWM's free tier needs no key but allows about 1 request per second.
let tikwmQueue = Promise.resolve();
function tikwm(path) {
  const call = tikwmQueue.then(async () => {
    let err;
    for (const base of BASES) {
      try { return await web.getJSON(base + path, { headers: HEADERS }); }
      catch (e) { err = e; }
    }
    throw err;
  });
  tikwmQueue = call.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1100)));
  return call;
}

module.exports = [
  {
    name: 'tiktokstalk', aliases: ['ttstalk', 'tiktokprofile'], category: 'stalk',
    desc: 'TikTok profile: followers, following, likes, bio + a few videos',
    usage: 'tiktokstalk <username>',
    async run(ctx) {
      const user = (ctx.args[0] || '').replace(/^@/, '').trim();
      if (!user) return ctx.reply(`Give a TikTok username:\n${ctx.prefix}tiktokstalk khaby.lame`);
      await ctx.react('🔎');
      try {
        const info = await tikwm(`/api/user/info?unique_id=${encodeURIComponent(user)}`);
        if (!info || info.code !== 0 || !info.data || !info.data.user) {
          console.error('[tiktokstalk] info:', info && info.code, info && info.msg);
          await ctx.react('❌');
          return ctx.reply(`Couldn't find *@${user}* on TikTok (or TikTok is rate-limiting). Try again or check the spelling.`);
        }
        const u = info.data.user, s = info.data.stats || {};
        const card =
          `🎵 *TikTok — @${u.uniqueId || user}*${u.verified ? ' ✔️' : ''}\n` +
          `${u.nickname ? `*${u.nickname}*\n` : ''}` +
          `\n👥 Followers: *${fmt(s.followerCount)}*` +
          `\n➡️ Following: *${fmt(s.followingCount)}*` +
          `\n❤️ Likes: *${fmt(s.heartCount || s.heart)}*` +
          `\n🎬 Videos: *${fmt(s.videoCount)}*` +
          `${u.signature ? `\n\n📝 ${u.signature}` : ''}` +
          `\n\n🔗 https://tiktok.com/@${u.uniqueId || user}`;

        const avatar = abs(TIKWM, u.avatarLarger || u.avatarMedium || u.avatarThumb);
        let sentCard = false;
        if (avatar) {
          try { const buf = await web.getBuffer(avatar); await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card }); sentCard = true; } catch {}
        }
        if (!sentCard) await ctx.reply(card);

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
              const cap = `🎬 ${v.title ? v.title.slice(0, 80) : 'video'}\n▶️ ${fmt(v.play_count)} plays · ❤️ ${fmt(v.digg_count)}`;
              await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'video/mp4', filename: 'tiktok.mp4' }, { caption: cap });
              sent++;
            } catch {}
          }
          if (!sent) console.error('[tiktokstalk] no videos:', posts && posts.code, posts && posts.msg);
          if (!sent) await ctx.reply('_(Profile loaded, but I couldn\'t pull videos right now.)_');
        } catch (e) { console.error('[tiktokstalk] posts:', e.message); }
        await ctx.react('✅');
      } catch (e) {
        console.error('[tiktokstalk]', e.message);
        await ctx.react('❌');
        return ctx.reply('TikTok lookup failed — the service may be down or rate-limiting. Try again shortly.');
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
        const card = `✈️ *Telegram — @${user}*\n*${title}*\n${extra ? `\n${extra}` : ''}${desc ? `\n\n📝 ${desc}` : ''}\n\n🔗 https://t.me/${user}`;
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
          `📸 *Instagram — @${u.username}*${u.is_verified ? ' ✔️' : ''}\n${u.full_name ? `*${u.full_name}*\n` : ''}` +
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
      const card = `𝕏 *Twitter/X — @${user}*\n🔗 https://x.com/${user}\n\n_(Full follower stats need a paid X API; here's the avatar + link.)_`;
      try {
        const buf = await web.getBuffer(`https://unavatar.io/twitter/${encodeURIComponent(user)}?fallback=false`, { timeout: 10000 });
        await ctx.bot.sendMedia(ctx.chatId, { buffer: buf, mimetype: 'image/jpeg' }, { caption: card });
        await ctx.react('✅');
      } catch { await ctx.react('❌'); return ctx.reply(card); }
    },
  },
];
