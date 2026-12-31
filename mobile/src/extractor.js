// On-device (local) extraction — the phone itself does the work, no server.
// Only public videos, and only content you own or have permission to download.
// If local extraction fails, the app falls back to the cloud server (Auto mode).

const UA_MOBILE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const UA_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export function platformOf(url) {
  const u = (url || '').toLowerCase();
  if (u.includes('youtu')) return 'YouTube';
  if (u.includes('facebook') || u.includes('fb.watch')) return 'Facebook';
  if (u.includes('tiktok')) return 'TikTok';
  if (u.includes('instagram')) return 'Instagram';
  return '';
}

function unescapeJsonString(s) {
  if (!s) return s;
  try {
    return JSON.parse(`"${s.replace(/"/g, '\\"')}"`);
  } catch {
    return s.replace(/\\u0026/g, '&').replace(/\\\//g, '/').replace(/\\u0025/g, '%');
  }
}

function ogTag(html, prop) {
  const m =
    html.match(new RegExp(`property="og:${prop}"[^>]*content="([^"]*)"`)) ||
    html.match(new RegExp(`content="([^"]*)"[^>]*property="og:${prop}"`));
  return m ? unescapeJsonString(m[1]) : null;
}

async function fetchText(url, ua = UA_MOBILE) {
  const res = await fetch(url, {
    headers: { 'User-Agent': ua, Accept: 'text/html,application/json' },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { text: await res.text(), finalUrl: res.url || url };
}

// ---------- YouTube (Innertube, from the phone's own connection) ----------
export function youtubeId(url) {
  const m = url.match(
    /(?:youtube\.com\/(?:watch\?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/,
  );
  return m ? m[1] : null;
}

const YT_CLIENTS = [
  {
    name: 'ANDROID_VR',
    ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; Quest 3) gzip',
    context: {
      clientName: 'ANDROID_VR', clientVersion: '1.60.19',
      deviceMake: 'Oculus', deviceModel: 'Quest 3',
      osName: 'Android', osVersion: '12L', androidSdkVersion: 32, hl: 'en', gl: 'US',
    },
  },
  {
    name: 'IOS',
    ua: 'com.google.ios.youtube/19.09.3 (iPhone16,2; U; CPU iOS 17_4 like Mac OS X)',
    context: {
      clientName: 'IOS', clientVersion: '19.09.3', deviceModel: 'iPhone16,2',
      osName: 'iPhone', osVersion: '17.4.1.21E236', hl: 'en', gl: 'US',
    },
  },
  {
    name: 'ANDROID',
    ua: 'com.google.android.youtube/19.09.37 (Linux; U; Android 11) gzip',
    context: {
      clientName: 'ANDROID', clientVersion: '19.09.37', androidSdkVersion: 30, hl: 'en', gl: 'US',
    },
  },
];

export function parseYouTubePlayer(data) {
  const status = data?.playabilityStatus?.status;
  if (status && status !== 'OK') {
    throw new Error(data.playabilityStatus.reason || `YouTube: ${status}`);
  }
  const details = data?.videoDetails || {};
  const streaming = data?.streamingData || {};
  const formats = [];
  for (const f of streaming.formats || []) {
    if (f.url && f.height) {
      formats.push({ height: f.height, label: `${f.height}p`, url: f.url, needsCloud: false });
    }
  }
  const seen = new Set(formats.map((f) => f.height));
  for (const f of streaming.adaptiveFormats || []) {
    // Video-only streams need merging with audio -> cloud server job.
    if (f.height && f.mimeType?.startsWith('video/') && !seen.has(f.height)) {
      seen.add(f.height);
      formats.push({ height: f.height, label: `${f.height}p`, url: null, needsCloud: true });
    }
  }
  formats.sort((a, b) => a.height - b.height);
  const audio = (streaming.adaptiveFormats || [])
    .filter((f) => f.url && f.mimeType?.startsWith('audio/'))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
  if (!formats.length) throw new Error('No downloadable formats found locally.');
  return {
    title: details.title || 'YouTube video',
    thumbnail: details.thumbnail?.thumbnails?.slice(-1)[0]?.url || null,
    duration_seconds: Number(details.lengthSeconds || 0),
    platform: 'YouTube',
    formats,
    audioUrl: audio?.url || null,
    source: 'local',
  };
}

async function extractYouTube(url) {
  const id = youtubeId(url);
  if (!id) throw new Error('Invalid YouTube link.');
  let lastError;
  for (const client of YT_CLIENTS) {
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': client.ua },
        body: JSON.stringify({
          videoId: id,
          context: { client: client.context },
          playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS' } },
          racyCheckOk: true,
          contentCheckOk: true,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseYouTubePlayer(await res.json());
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error('YouTube local extraction failed.');
}

// ---------- TikTok ----------
export function parseTikTokHtml(html) {
  const m = html.match(
    /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/,
  );
  if (m) {
    const data = JSON.parse(m[1]);
    const item =
      data?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
    if (item?.video) {
      const formats = [];
      for (const b of item.video.bitrateInfo || []) {
        const addr = b.PlayAddr;
        const url = addr?.UrlList?.[0];
        if (!url) continue;
        const side = Math.min(addr.Width || 0, addr.Height || 0) || addr.Height;
        if (side && !formats.some((f) => f.height === side)) {
          formats.push({ height: side, label: `${side}p`, url, needsCloud: false });
        }
      }
      if (!formats.length && item.video.playAddr) {
        formats.push({ height: 720, label: '720p', url: item.video.playAddr, needsCloud: false });
      }
      formats.sort((a, b) => a.height - b.height);
      if (formats.length) {
        return {
          title: item.desc || 'TikTok video',
          thumbnail: item.video.cover || item.video.originCover || null,
          duration_seconds: item.video.duration || 0,
          platform: 'TikTok',
          formats,
          audioUrl: item.music?.playUrl || null,
          source: 'local',
        };
      }
    }
  }
  const play = html.match(/"playAddr":"([^"]+)"/);
  if (play) {
    return {
      title: ogTag(html, 'title') || 'TikTok video',
      thumbnail: ogTag(html, 'image'),
      duration_seconds: 0,
      platform: 'TikTok',
      formats: [{ height: 720, label: '720p', url: unescapeJsonString(play[1]), needsCloud: false }],
      audioUrl: null,
      source: 'local',
    };
  }
  throw new Error('TikTok local extraction failed.');
}

async function extractTikTok(url) {
  const { text } = await fetchText(url);
  return parseTikTokHtml(text);
}

// ---------- Instagram ----------
export function parseInstagramHtml(html) {
  const video =
    html.match(/"video_url":"([^"]+)"/) ||
    html.match(/property="og:video"[^>]*content="([^"]*)"/);
  if (!video) throw new Error('Instagram local extraction failed (login may be required).');
  return {
    title: ogTag(html, 'title') || 'Instagram video',
    thumbnail: ogTag(html, 'image'),
    duration_seconds: 0,
    platform: 'Instagram',
    formats: [{ height: 720, label: 'HD', url: unescapeJsonString(video[1]), needsCloud: false }],
    audioUrl: null,
    source: 'local',
  };
}

async function extractInstagram(url) {
  const code = url.match(/instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)?.[1];
  const targets = code
    ? [`https://www.instagram.com/p/${code}/embed/captioned/`, url]
    : [url];
  let lastError;
  for (const target of targets) {
    try {
      const { text } = await fetchText(target, UA_DESKTOP);
      return parseInstagramHtml(text);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

// ---------- Facebook ----------
export function parseFacebookHtml(html) {
  const hd = html.match(/"browser_native_hd_url":"([^"]+)"/) ||
    html.match(/"playable_url_quality_hd":"([^"]+)"/);
  const sd = html.match(/"browser_native_sd_url":"([^"]+)"/) ||
    html.match(/"playable_url":"([^"]+)"/);
  const formats = [];
  if (sd) formats.push({ height: 360, label: '360p', url: unescapeJsonString(sd[1]), needsCloud: false });
  if (hd) formats.push({ height: 720, label: '720p HD', url: unescapeJsonString(hd[1]), needsCloud: false });
  if (!formats.length) throw new Error('Facebook local extraction failed (login may be required).');
  return {
    title: ogTag(html, 'title') || 'Facebook video',
    thumbnail: ogTag(html, 'image'),
    duration_seconds: 0,
    platform: 'Facebook',
    formats,
    audioUrl: null,
    source: 'local',
  };
}

async function extractFacebook(url) {
  const { text } = await fetchText(url, UA_DESKTOP);
  return parseFacebookHtml(text);
}

export async function extractLocal(url) {
  const platform = platformOf(url);
  if (!platform) throw new Error('Use a YouTube, Facebook, TikTok or Instagram link.');
  if (platform === 'YouTube') return extractYouTube(url);
  if (platform === 'TikTok') return extractTikTok(url);
  if (platform === 'Instagram') return extractInstagram(url);
  return extractFacebook(url);
}
