const crypto = require('crypto');
const RSSParser = require('rss-parser');
const NodeCache = require('node-cache');
const { parseReleaseTitle, extractImdbId } = require('./titleParser');

const feedCache = new NodeCache({ stdTTL: 900, checkperiod: 120 });

const parser = new RSSParser({
  customFields: {
    item: [
      ['media:content', 'mediaContent', { keepArray: true }],
      ['media:thumbnail', 'mediaThumbnail', { keepArray: true }],
      ['content:encoded', 'contentEncoded'],
    ],
  },
});

const VIDEO_EXT_REGEX = /\.(mp4|mkv|m3u8|webm|avi|mov|ts)(?:$|[?#])/i;
const MAGNET_REGEX = /magnet:\?xt=urn:btih:([a-zA-Z0-9]{32,40})[^\s"'<>]*/gi;
const URL_REGEX = /https?:\/\/[^\s"'<>()]+/gi;

function base32ToHex(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = base32.toUpperCase().replace(/=+$/, '');
  let bits = '';
  for (const char of clean) {
    const val = alphabet.indexOf(char);
    if (val === -1) return null;
    bits += val.toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i + 4 <= bits.length; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex.length >= 40 ? hex.slice(0, 40).toLowerCase() : null;
}

function parseMagnetUri(magnetUri) {
  const match = magnetUri.match(/xt=urn:btih:([a-zA-Z0-9]{32,40})/i);
  if (!match) return null;
  let infoHash = match[1];
  if (infoHash.length === 32) {
    const converted = base32ToHex(infoHash);
    if (!converted) return null;
    infoHash = converted;
  } else {
    infoHash = infoHash.toLowerCase();
  }

  const trackers = [];
  try {
    const query = magnetUri.split('?')[1] || '';
    const params = new URLSearchParams(query);
    for (const tr of params.getAll('tr')) {
      if (tr) trackers.push(`tracker:${tr}`);
    }
  } catch {
    // ignore malformed query
  }

  return {
    kind: 'torrent',
    infoHash,
    magnet: magnetUri,
    sources: trackers,
  };
}

function isVideoUrl(url, mimeType = '') {
  if (!url || typeof url !== 'string') return false;
  if (mimeType && /^video\//i.test(mimeType)) return true;
  if (
    mimeType &&
    /application\/(x-mpegurl|vnd\.apple\.mpegurl)/i.test(mimeType)
  ) {
    return true;
  }
  return VIDEO_EXT_REGEX.test(url);
}

function extractPoster(item) {
  if (item.enclosure && item.enclosure.url && /^image\//i.test(item.enclosure.type || '')) {
    return item.enclosure.url;
  }
  if (Array.isArray(item.mediaThumbnail)) {
    for (const thumb of item.mediaThumbnail) {
      const url = thumb?.$?.url || thumb?.url;
      if (url) return url;
    }
  }
  if (Array.isArray(item.mediaContent)) {
    for (const media of item.mediaContent) {
      const url = media?.$?.url || media?.url;
      const type = media?.$?.type || media?.type || '';
      const medium = media?.$?.medium || '';
      if (url && (medium === 'image' || /^image\//i.test(type))) {
        return url;
      }
    }
  }
  const html = item.contentEncoded || item.content || item.summary || '';
  const imgMatch = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return imgMatch ? imgMatch[1] : null;
}

function extractPlayableSources(item) {
  const sources = [];
  const seen = new Set();

  const addSource = (src) => {
    const key = src.infoHash ? `hash:${src.infoHash}` : `url:${src.url}`;
    if (seen.has(key)) return;
    seen.add(key);
    sources.push(src);
  };

  // 1. Check <enclosure>
  if (item.enclosure && item.enclosure.url) {
    const encUrl = item.enclosure.url.trim();
    const encType = item.enclosure.type || '';
    if (encUrl.startsWith('magnet:')) {
      const parsed = parseMagnetUri(encUrl);
      if (parsed) addSource(parsed);
    } else if (isVideoUrl(encUrl, encType)) {
      addSource({ kind: 'http', url: encUrl, mimeType: encType });
    }
  }

  // 2. Check <media:content>
  if (Array.isArray(item.mediaContent)) {
    for (const media of item.mediaContent) {
      const url = media?.$?.url || media?.url;
      const type = media?.$?.type || media?.type || '';
      const medium = media?.$?.medium || '';
      if (!url) continue;
      if (url.startsWith('magnet:')) {
        const parsed = parseMagnetUri(url);
        if (parsed) addSource(parsed);
      } else if (medium === 'video' || isVideoUrl(url, type)) {
        addSource({ kind: 'http', url, mimeType: type });
      }
    }
  }

  // 3. Scan link + text fields for magnet links and direct video URLs
  const textBlob = [
    item.link || '',
    item.contentEncoded || '',
    item.content || '',
    item.summary || '',
  ].join('\n');

  const magnetMatches = textBlob.match(MAGNET_REGEX) || [];
  for (const mag of magnetMatches) {
    const parsed = parseMagnetUri(mag.replace(/&amp;/g, '&'));
    if (parsed) addSource(parsed);
  }

  const urlMatches = textBlob.match(URL_REGEX) || [];
  for (const candidateUrl of urlMatches) {
    if (isVideoUrl(candidateUrl)) {
      addSource({ kind: 'http', url: candidateUrl, mimeType: '' });
    }
  }

  return sources;
}

function makeItemId(feedUrl, item) {
  const basis = `${feedUrl}::${item.guid || item.id || item.link || item.title || ''}`;
  const hash = crypto.createHash('sha1').update(basis).digest('hex').slice(0, 16);
  return `rss:${hash}`;
}

function stripHtml(html) {
  if (!html || typeof html !== 'string') return '';
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function parseFeedXml(xmlString, feedMeta) {
  const parsed = await parser.parseString(xmlString);
  const feedTitle = feedMeta.name || parsed.title || 'RSS Feed';

  const items = (parsed.items || []).map((item) => {
    const rawTitle = (item.title || 'Untitled').trim();
    const parsedTitle = parseReleaseTitle(rawTitle);
    const fullText = [
      rawTitle,
      item.link || '',
      item.guid || '',
      item.contentEncoded || '',
      item.content || '',
      item.summary || '',
    ].join(' ');

    const imdbId = parsedTitle.imdbId || extractImdbId(fullText);
    const inferredType =
      feedMeta.type === 'movie' || feedMeta.type === 'series'
        ? feedMeta.type
        : parsedTitle.isSeries
          ? 'series'
          : 'movie';

    const sources = extractPlayableSources(item);
    const poster = extractPoster(item);
    const description = stripHtml(item.contentSnippet || item.summary || item.content || '').slice(0, 500);

    return {
      id: makeItemId(feedMeta.url, item),
      feedName: feedTitle,
      feedUrl: feedMeta.url,
      feedType: feedMeta.type || 'both',
      inferredType,
      rawTitle,
      cleanTitle: parsedTitle.cleanTitle || rawTitle,
      normalizedTitle: parsedTitle.normalizedTitle,
      year: parsedTitle.year,
      season: parsedTitle.season,
      episode: parsedTitle.episode,
      tags: parsedTitle.tags,
      imdbId,
      link: item.link || null,
      pubDate: item.isoDate || item.pubDate || null,
      poster,
      description,
      sources,
    };
  });

  return {
    title: feedTitle,
    url: feedMeta.url,
    items,
  };
}

async function fetchFeed(feedMeta, ttlMinutes = 15) {
  const cacheKey = `feed:${feedMeta.url}`;
  const cached = feedCache.get(cacheKey);
  if (cached) return cached;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(feedMeta.url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Stremio-Nuvio-RSS-Addon/1.0 (+https://github.com)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} fetching ${feedMeta.url}`);
    }

    const xml = await response.text();
    const result = await parseFeedXml(xml, feedMeta);
    feedCache.set(cacheKey, result, ttlMinutes * 60);
    return result;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchAllFeeds(feeds, ttlMinutes = 15) {
  if (!Array.isArray(feeds) || feeds.length === 0) return [];
  const results = await Promise.allSettled(
    feeds.map((feed) => fetchFeed(feed, ttlMinutes))
  );

  const items = [];
  for (const res of results) {
    if (res.status === 'fulfilled' && Array.isArray(res.value.items)) {
      items.push(...res.value.items);
    }
  }
  return items;
}

function clearFeedCache() {
  feedCache.flushAll();
}

module.exports = {
  parseMagnetUri,
  parseFeedXml,
  fetchFeed,
  fetchAllFeeds,
  clearFeedCache,
};
