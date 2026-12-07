const { XMLParser } = require('fast-xml-parser');
const { parseReleaseTitle, extractImdbId } = require('./titleParser');

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
});

const VIDEO_EXT_REGEX = /\.(mp4|mkv|m3u8|webm|avi|mov|ts)(?:$|[?#])/i;
const MAGNET_REGEX = /magnet:\?xt=urn:btih:([a-zA-Z0-9]{32,40})[^\s"'<>]*/gi;
const URL_REGEX = /https?:\/\/[^\s"'<>()]+/gi;

function fnv1aHex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function asArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function textOf(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number') return String(val);
  if (typeof val === 'object') {
    if (typeof val['#text'] === 'string') return val['#text'];
    if (typeof val['@_href'] === 'string') return val['@_href'];
  }
  return '';
}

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

function normalizeRawItem(raw) {
  // Supports both RSS 2.0 <item> and Atom <entry>
  const links = asArray(raw.link);
  let link = '';
  const atomEnclosures = [];

  for (const l of links) {
    if (typeof l === 'string') {
      if (!link) link = l;
    } else if (l && typeof l === 'object') {
      const rel = l['@_rel'] || '';
      const href = l['@_href'] || l['#text'] || '';
      if (rel === 'enclosure' && href) {
        atomEnclosures.push({ url: href, type: l['@_type'] || '' });
      } else if (!link && href) {
        link = href;
      }
    }
  }

  const enclosures = [
    ...asArray(raw.enclosure).map((e) => ({
      url: e?.['@_url'] || e?.url || '',
      type: e?.['@_type'] || e?.type || '',
    })),
    ...atomEnclosures,
  ].filter((e) => e.url);

  const mediaContent = asArray(raw['media:content']).map((m) => ({
    url: m?.['@_url'] || m?.url || '',
    type: m?.['@_type'] || m?.type || '',
    medium: m?.['@_medium'] || m?.medium || '',
  }));

  const mediaThumbnail = asArray(raw['media:thumbnail']).map((t) => ({
    url: t?.['@_url'] || t?.url || '',
  }));

  return {
    title: textOf(raw.title),
    link,
    guid: textOf(raw.guid) || textOf(raw.id),
    pubDate: textOf(raw.pubDate) || textOf(raw.updated) || textOf(raw.published) || null,
    contentEncoded: textOf(raw['content:encoded']),
    content: textOf(raw.content),
    summary: textOf(raw.description) || textOf(raw.summary),
    enclosures,
    mediaContent,
    mediaThumbnail,
  };
}

function extractPoster(item) {
  for (const enc of item.enclosures) {
    if (enc.url && /^image\//i.test(enc.type)) {
      return enc.url;
    }
  }
  for (const thumb of item.mediaThumbnail) {
    if (thumb.url) return thumb.url;
  }
  for (const media of item.mediaContent) {
    if (media.url && (media.medium === 'image' || /^image\//i.test(media.type))) {
      return media.url;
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

  for (const enc of item.enclosures) {
    const encUrl = enc.url.trim();
    const encType = enc.type || '';
    if (encUrl.startsWith('magnet:')) {
      const parsed = parseMagnetUri(encUrl);
      if (parsed) addSource(parsed);
    } else if (isVideoUrl(encUrl, encType)) {
      addSource({ kind: 'http', url: encUrl, mimeType: encType });
    }
  }

  for (const media of item.mediaContent) {
    if (!media.url) continue;
    if (media.url.startsWith('magnet:')) {
      const parsed = parseMagnetUri(media.url);
      if (parsed) addSource(parsed);
    } else if (media.medium === 'video' || isVideoUrl(media.url, media.type)) {
      addSource({ kind: 'http', url: media.url, mimeType: media.type });
    }
  }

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
  const basis = `${feedUrl}::${item.guid || item.link || item.title || ''}`;
  return `rss:${fnv1aHex(basis)}`;
}

function stripHtml(html) {
  if (!html || typeof html !== 'string') return '';
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function parseFeedXml(xmlString, feedMeta) {
  const doc = xmlParser.parse(xmlString);
  const channel = doc?.rss?.channel || doc?.['rdf:RDF']?.channel;
  const atomFeed = doc?.feed;

  const channelTitle = textOf(channel?.title) || textOf(atomFeed?.title);
  const rawItems = channel
    ? asArray(channel.item || doc?.['rdf:RDF']?.item)
    : asArray(atomFeed?.entry);

  const feedTitle = feedMeta.name || channelTitle || 'RSS Feed';

  const items = rawItems.map((raw) => {
    const item = normalizeRawItem(raw);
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
    const description = stripHtml(item.summary || item.content || item.contentEncoded || '').slice(0, 500);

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
      pubDate: item.pubDate,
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

async function fetchFeedUncached(feedMeta) {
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
    return await parseFeedXml(xml, feedMeta);
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  parseMagnetUri,
  parseFeedXml,
  fetchFeedUncached,
};
