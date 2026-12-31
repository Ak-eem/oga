// Cloudflare Worker behind .tiktokstalk and .tiktokfind.
// Deploy: Cloudflare dashboard > the Worker > Edit code > replace all > Deploy.
// Try experiments in a SEPARATE Worker: pasting a probe over this one breaks the bot.
//
//   /?handle=nasa       -> profile stats + up to 5 recent videos (JSON)
//   /?handle=nasa&v=0   -> the mp4 for video 0..4
//   /?video=<id>        -> what we know about one video, by its id (JSON)
//   /?video=<id>&dl=1   -> that video's mp4, best quality available
//   /?video=<id>&probe=1-> every file TikTok offers for it, in the order we try them
//   /?find=<name>       -> search TikTok for a person, from Cloudflare's IP
//   /?find=<name>&raw=1 -> what each search endpoint actually returned (debugging)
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
async function getVideoById(id) {
  const r = await fetch(`https://www.tiktok.com/@i/video/${encodeURIComponent(id)}`, { headers: HEADERS });
  const html = await r.text();
  // The CDN only serves us the file if we hand back the cookies it just set.
  const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie() : [])
    .map((c) => c.split(';')[0]).join('; ');
  const m = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return { ok: false, error: 'no video data (status ' + r.status + ', ' + html.length + ' bytes)' };
  const detail = (JSON.parse(m[1]).__DEFAULT_SCOPE__ || {})['webapp.video-detail'] || {};
  const item = detail.itemInfo && detail.itemInfo.itemStruct;
  if (!item) return { ok: false, error: 'TikTok status ' + detail.statusCode };

  const v = item.video || {};
  return {
    ok: true,
    id: item.id || String(id),
    handle: (item.author || {}).uniqueId || '',
    desc: item.desc || '',
    width: v.width || null,
    height: v.height || null,
    cookie,
    files: candidates(v),
  };
}

// Every file TikTok lists for a video, best first. H.264 is preferred over
// H.265 even at a lower bitrate: H.265 would have to be re-encoded to play on
// WhatsApp, and re-encoding is exactly what costs quality.
function candidates(v) {
  const out = [];
  for (const b of v.bitrateInfo || []) {
    const codec = String(b.CodecType || '').toLowerCase();
    for (const url of ((b.PlayAddr || {}).UrlList || [])) {
      out.push({ url, bitrate: b.Bitrate || 0, codec: codec || '?', from: 'bitrateInfo' });
    }
  }
  if (v.playAddr) out.push({ url: v.playAddr, bitrate: 0, codec: 'h264', from: 'playAddr' });
  if (v.downloadAddr) out.push({ url: v.downloadAddr, bitrate: 0, codec: 'h264', from: 'downloadAddr' });

  const old = (c) => c.includes('h265') || c.includes('bytevc') || c.includes('hvc');
  const h264 = out.filter((f) => !old(f.codec)).sort((a, b) => b.bitrate - a.bitrate);
  const hevc = out.filter((f) => old(f.codec)).sort((a, b) => b.bitrate - a.bitrate);
  return [...h264, ...hevc];
}

// The CDN answers a refused request with an HTML page under a 200, so trusting
// the status alone hands the bot a "video" that is really a web page.
function looksLikeVideo(buf) {
  const h = new Uint8Array(buf.slice(0, 12));
  if (!h.length || h[0] === 0x3c) return false;                      // '<' = HTML
  const tag = String.fromCharCode(h[4], h[5], h[6], h[7]);
  return tag === 'ftyp' || buf.byteLength > 200000;
}

// Try each file in turn and return the first one that is really a video.
async function fetchFile(files, cookie) {
  const tried = [];
  for (const f of files.slice(0, 6)) {
    try {
      const res = await fetch(f.url, {
        headers: { ...HEADERS, accept: '*/*', referer: 'https://www.tiktok.com/', range: 'bytes=0-', cookie },
      });
      const buf = await res.arrayBuffer();
      if ((res.ok || res.status === 206) && looksLikeVideo(buf)) return { buf, file: f, tried };
      tried.push({ from: f.from, codec: f.codec, status: res.status, bytes: buf.byteLength,
                   type: res.headers.get('content-type') || '' });
    } catch (e) {
      tried.push({ from: f.from, codec: f.codec, error: String(e) });
    }
  }
  return { buf: null, tried };
}


// Searching TikTok for a person. TESTED AND DEAD — kept only so nobody
// spends another evening rediscovering why.
//
// From Cloudflare the search page is served in full, 384 KB of it, so this is
// not the IP block that stops the laptop. It is simply the app shell: title
// "TikTok - Make Your Day", and not one `uniqueId` or `tiktok.com/@` anywhere
// in those 384 KB. Results are fetched afterwards by signed XHR carrying
// X-Bogus and msToken, which we cannot produce. The two api/search endpoints
// answer 200 with zero bytes for the same reason.
//
// Checked 2026-12-31 against "everyone loves amara", "sabinus" and "kiekie":
// four endpoints, three queries, no handles.
const SEARCH_URLS = (q) => [
  ['search', `https://www.tiktok.com/search?q=${q}`],
  ['search/user', `https://www.tiktok.com/search/user?q=${q}`],
  ['api/general', `https://www.tiktok.com/api/search/general/full/?keyword=${q}&offset=0&count=10&aid=1988`],
  ['api/user', `https://www.tiktok.com/api/search/user/full/?keyword=${q}&offset=0&count=10&aid=1988`],
];

// Handles can sit in the page blob or anywhere in the markup; take both.
function handlesFrom(text) {
  const found = new Map();
  for (const m of text.matchAll(/"uniqueId":"([A-Za-z0-9._]{2,24})"/g)) {
    found.set(m[1], (found.get(m[1]) || 0) + 1);
  }
  for (const m of text.matchAll(/tiktok\.com\/@([A-Za-z0-9._]{2,24})/g)) {
    found.set(m[1], (found.get(m[1]) || 0) + 1);
  }
  // Most-repeated first: the person searched for dominates their own results.
  return [...found.entries()].sort((a, b) => b[1] - a[1]).map(([handle, seen]) => ({ handle, seen }));
}

async function findPeople(name, raw) {
  const q = encodeURIComponent(name);
  const tried = [];
  for (const [label, u] of SEARCH_URLS(q)) {
    try {
      const r = await fetch(u, { headers: { ...HEADERS, referer: 'https://www.tiktok.com/' } });
      const text = await r.text();
      const people = handlesFrom(text);
      tried.push({ endpoint: label, status: r.status, bytes: text.length, found: people.length,
                   sample: raw ? text.slice(0, 180) : undefined });
      if (people.length) return { ok: true, via: label, people: people.slice(0, 8), tried };
    } catch (e) {
      tried.push({ endpoint: label, error: String(e) });
    }
  }
  return { ok: false, error: 'no endpoint returned a handle', tried };
}

export default {
  async fetch(req) {
    try {
      const url = new URL(req.url);
      const find = (url.searchParams.get('find') || '').trim();
      if (find) {
        const out = await findPeople(find, url.searchParams.get('raw'));
        return json(out, out.ok ? 200 : 404);
      }

      const videoId = (url.searchParams.get('video') || '').replace(/\D/g, '');
      if (videoId) {
        const info = await getVideoById(videoId);
        if (!info.ok) return json(info, 404);
        const best = info.files[0] || null;
        if (!url.searchParams.get('dl')) {
          const { cookie, files, ...rest } = info;
          return json(url.searchParams.get('probe')
            ? { ...rest, files: files.map(({ url: u, ...f }) => f) }
            : { ...rest, bitrate: best && best.bitrate, codec: best && best.codec, qualities: files.length });
        }
        const got = await fetchFile(info.files, info.cookie);
        if (!got.buf) return json({ ok: false, error: 'every file was refused', tried: got.tried }, 502);
        return new Response(got.buf, {
          headers: {
            'content-type': 'video/mp4',
            'content-length': String(got.buf.byteLength),
            'x-codec': got.file.codec,
            'x-bitrate': String(got.file.bitrate),
          },
        });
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
