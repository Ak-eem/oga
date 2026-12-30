// Cloudflare Worker behind .tiktokstalk and .tiktokfind.
// Deploy: Cloudflare dashboard > the Worker > Edit code > replace all > Deploy.
// Try experiments in a SEPARATE Worker: pasting a probe over this one breaks the bot.
//
//   /?handle=nasa       -> profile stats + up to 5 recent videos (JSON)
//   /?handle=nasa&v=0   -> the mp4 for video 0..4
//   /?video=<id>        -> what we know about one video, by its id (JSON)
//   /?video=<id>&dl=1   -> that video's mp4, best quality available
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' };

const json = (o, status = 200) => new Response(JSON.stringify(o, null, 1), {
  status, headers: { 'content-type': 'application/json' },
});

async function getProfile(handle) {
  const r = await fetch('https://www.tiktok.com/@' + encodeURIComponent(handle), { headers: HEADERS });
  const html = await r.text();
  const m = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return { ok: false, error: 'no profile data (status ' + r.status + ')' };
  const detail = (JSON.parse(m[1]).__DEFAULT_SCOPE__ || {})['webapp.user-detail'] || {};
  const user = (detail.userInfo || {}).user;
  if (!user || !user.uniqueId) {
    return { ok: false, error: detail.statusCode === 10221 ? 'no such user' : 'TikTok status ' + detail.statusCode };
  }
  const st = detail.userInfo.stats || {};
  return {
    ok: true,
    handle: user.uniqueId,
    nickname: user.nickname || '',
    followers: st.followerCount ?? null,
    hearts: st.heart ?? st.heartCount ?? null,
    videosCount: st.videoCount ?? null,
  };
}

// The profile page no longer lists videos, but the embed page still does.
async function getVideos(handle) {
  const r = await fetch('https://www.tiktok.com/embed/@' + encodeURIComponent(handle), { headers: HEADERS });
  const html = await r.text();
  const ids = [...new Set([...html.matchAll(/video\/(\d{19})/g)].map((m) => m[1]))];
  const plays = [...html.matchAll(/playCount":(\d+)/g)].map((m) => Number(m[1]));
  const srcs = [...html.matchAll(/playAddr":"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse('"' + m[1] + '"'));
  return { ids, plays, srcs };
}

// One video by its id, whatever account it belongs to. The id is enough: the
// handle in a TikTok link is ignored, so this still works after a rename.
// Picks the highest bitrate on offer, so the quality does not drop.
async function getVideoById(id) {
  const r = await fetch(`https://www.tiktok.com/@i/video/${encodeURIComponent(id)}`, { headers: HEADERS });
  const html = await r.text();
  const m = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return { ok: false, error: 'no video data (status ' + r.status + ', ' + html.length + ' bytes)' };
  const detail = (JSON.parse(m[1]).__DEFAULT_SCOPE__ || {})['webapp.video-detail'] || {};
  const item = detail.itemInfo && detail.itemInfo.itemStruct;
  if (!item) return { ok: false, error: 'TikTok status ' + detail.statusCode };

  const v = item.video || {};
  const rates = (v.bitrateInfo || [])
    .map((b) => ({ bitrate: b.Bitrate || 0, url: ((b.PlayAddr || {}).UrlList || []).slice(-1)[0] }))
    .filter((b) => b.url)
    .sort((a, b) => b.bitrate - a.bitrate);
  const best = rates[0];
  return {
    ok: true,
    id: item.id || String(id),
    handle: (item.author || {}).uniqueId || '',
    desc: item.desc || '',
    width: v.width || null,
    height: v.height || null,
    bitrate: best ? best.bitrate : null,
    qualities: rates.length,
    src: best ? best.url : (v.playAddr || ''),
  };
}

export default {
  async fetch(req) {
    try {
      const url = new URL(req.url);
      const videoId = (url.searchParams.get('video') || '').replace(/\D/g, '');
      if (videoId) {
        const info = await getVideoById(videoId);
        if (!info.ok || !url.searchParams.get('dl')) return json(info, info.ok ? 200 : 404);
        const vr = await fetch(info.src, { headers: { ...HEADERS, referer: 'https://www.tiktok.com/' } });
        if (!vr.ok) return json({ ok: false, error: 'cdn ' + vr.status }, 502);
        const buf = await vr.arrayBuffer();
        return new Response(buf, { headers: { 'content-type': 'video/mp4', 'content-length': String(buf.byteLength) } });
      }

      const handle = (url.searchParams.get('handle') || '').replace(/^@+/, '').trim();
      if (!handle) return json({ ok: false, error: 'missing ?handle= or ?video=' });

      const v = url.searchParams.get('v');
      if (v !== null) {
        // Errors here use a non-200 status so the bot never sends JSON as an mp4.
        const src = (await getVideos(handle)).srcs[Number(v) || 0];
        if (!src) return json({ ok: false, error: 'no video at that index' }, 404);
        const vr = await fetch(src, { headers: { ...HEADERS, referer: 'https://www.tiktok.com/' } });
        if (!vr.ok) return json({ ok: false, error: 'cdn ' + vr.status }, 502);
        const buf = await vr.arrayBuffer();
        return new Response(buf, { headers: { 'content-type': 'video/mp4', 'content-length': String(buf.byteLength) } });
      }

      const out = await getProfile(handle);
      if (!out.ok) return json(out);
      out.videos = [];
      try {
        const { ids, plays, srcs } = await getVideos(out.handle);
        out.videos = ids.slice(0, 5).map((id, i) => ({
          desc: '',
          play: plays.length === ids.length ? plays[i] : null,
          likes: null,
          url: 'https://www.tiktok.com/@' + out.handle + '/video/' + id,
          src: srcs[i] ? url.origin + '/?handle=' + encodeURIComponent(out.handle) + '&v=' + i : null,
        }));
      } catch (e) { out.videosError = String(e); }
      return json(out);
    } catch (e) {
      return json({ ok: false, error: String(e) }, 500);
    }
  },
};
