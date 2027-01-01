/**
 * Video link parsing for the in-app video library.
 *
 * The library only stores the URL (plus platform and video id) on this
 * device — no video file is downloaded. Bilibili / YouTube / Douyin links can
 * be played inside an embedded iframe when online; other links open in the
 * browser. Share text copied from apps (for example Bilibili's
 * "【标题】 https://b23.tv/xxxx") is accepted as-is: the first URL is
 * extracted and the title hint is reused when the user left the title blank.
 */

export const PLATFORM_LABEL = Object.freeze({
  bilibili: '哔哩哔哩',
  youtube: 'YouTube',
  douyin: '抖音',
  web: '网页链接',
});

const URL_PATTERN = /https?:\/\/[^\s<>"'`，。！？、；：（）【】]+/i;

function trimTrailingPunctuation(value) {
  return String(value || '').replace(/[).,;!?\]]+$/g, '');
}

/** First http(s) URL inside pasted text, or '' when none exists. */
export function extractUrlFromText(input) {
  const text = String(input || '').trim();
  if (!text) return '';
  const match = text.match(URL_PATTERN);
  return match ? trimTrailingPunctuation(match[0]) : '';
}

/** Title hint from share text: 【标题】 wins, otherwise the text before URL. */
export function guessTitleFromShareText(input) {
  const text = String(input || '').trim();
  if (!text) return '';
  const bracket = text.match(/【([^】]{2,60})】/);
  if (bracket) return bracket[1].trim();
  const withoutUrl = text.replace(URL_PATTERN, '').trim();
  // Drop common share-code noise; keep readable leading words.
  const cleaned = withoutUrl
    .replace(/复制(此)?(链接|消息)?.*$/g, '')
    .replace(/^(分享|推荐|视频)\s*/g, '')
    .trim();
  if (cleaned.length >= 2) return cleaned.slice(0, 60);
  return '';
}

function parseBilibili(url, parsed) {
  const bv = url.match(/BV[0-9A-Za-z]{10}/);
  const av = url.match(/\/av(\d+)/i) || url.match(/[?&]aid=(\d+)/i);
  const pageMatch = url.match(/[?&]p=(\d+)/i);
  const page = pageMatch ? pageMatch[1] : '1';
  if (bv) {
    const videoId = bv[0];
    return {
      videoId,
      embedUrl: `https://player.bilibili.com/player.html?bvid=${videoId}&page=${page}&high_quality=1&danmaku=0`,
    };
  }
  if (av) {
    const aid = av[1];
    return {
      videoId: `av${aid}`,
      embedUrl: `https://player.bilibili.com/player.html?aid=${aid}&page=${page}&high_quality=1&danmaku=0`,
    };
  }
  // b23.tv short links or mobile share links without a visible id: only the
  // URL is stored; the card opens it in the browser (or resolves online).
  return {
    videoId: '',
    embedUrl: '',
  };
}

function parseYoutube(parsed) {
  const host = parsed.hostname.toLowerCase();
  let videoId = '';
  if (host === 'youtu.be') {
    videoId = parsed.pathname.split('/').filter(Boolean)[0] || '';
  } else {
    videoId = parsed.searchParams.get('v') || '';
    if (!videoId) {
      const match = parsed.pathname.match(/\/(?:shorts|embed|live)\/([\w-]{6,})/);
      videoId = match ? match[1] : '';
    }
  }
  return {
    videoId,
    embedUrl: videoId ? `https://www.youtube.com/embed/${videoId}` : '',
  };
}

function parseDouyin(parsed, url) {
  const match =
    parsed.pathname.match(/\/video\/(\d+)/) ||
    parsed.pathname.match(/\/note\/(\d+)/) ||
    url.match(/[?&]vid=(\d+)/);
  const videoId = match ? match[1] : '';
  return {
    videoId,
    embedUrl: videoId
      ? `https://open.douyin.com/player/video?vid=${videoId}&autoplay=0`
      : '',
  };
}

/**
 * Parse one pasted link / share text.
 * Returns null when no http(s) URL can be found.
 */
export function parseVideoLink(input) {
  const url = extractUrlFromText(input);
  if (!url) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    return null;
  }
  if (!/^https?:$/.test(parsed.protocol)) return null;
  const host = parsed.hostname.toLowerCase();

  let platform = 'web';
  let videoId = '';
  let embedUrl = '';

  if (
    host === 'b23.tv' ||
    host === 'bilibili.com' ||
    host.endsWith('.bilibili.com') ||
    host.endsWith('.bilibili.tv')
  ) {
    platform = 'bilibili';
    ({ videoId, embedUrl } = parseBilibili(url, parsed));
  } else if (host === 'youtu.be' || host.endsWith('youtube.com')) {
    platform = 'youtube';
    ({ videoId, embedUrl } = parseYoutube(parsed));
  } else if (host.endsWith('douyin.com') || host.endsWith('iesdouyin.com')) {
    platform = 'douyin';
    ({ videoId, embedUrl } = parseDouyin(parsed, url));
  }

  return {
    url,
    platform,
    platformLabel: PLATFORM_LABEL[platform] || PLATFORM_LABEL.web,
    videoId,
    embedUrl,
    canEmbed: Boolean(embedUrl),
    titleHint: guessTitleFromShareText(input),
  };
}

/** Short display label such as "哔哩哔哩 · BV1xx…" for one saved link. */
export function describeVideoLink(url) {
  const info = parseVideoLink(url);
  if (!info) return '网页链接';
  return info.videoId
    ? `${info.platformLabel} · ${info.videoId}`
    : info.platformLabel;
}
