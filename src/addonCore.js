const { normalizeTitle } = require('./titleParser');
const { version: ADDON_VERSION } = require('../package.json');

const PAGE_SIZE = 50;

function getManifest(config) {
  const feeds = Array.isArray(config.feeds) ? config.feeds : [];
  const feedCount = feeds.length;

  const catalogs = [];
  feeds.forEach((feed, idx) => {
    const extra = [
      { name: 'search', isRequired: false },
      { name: 'skip', isRequired: false },
    ];
    if (feed.type === 'movie' || feed.type === 'both') {
      catalogs.push({
        type: 'movie',
        id: `rss-feed-${idx}`,
        name: feed.type === 'both' ? `${feed.name} (Movies)` : feed.name,
        extra,
      });
    }
    if (feed.type === 'series' || feed.type === 'both') {
      catalogs.push({
        type: 'series',
        id: `rss-feed-${idx}`,
        name: feed.type === 'both' ? `${feed.name} (Series)` : feed.name,
        extra,
      });
    }
  });

  const movieFeeds = feeds
    .filter((f) => f.type === 'movie' || f.type === 'both')
    .map((f) => f.name);
  const seriesFeeds = feeds
    .filter((f) => f.type === 'series' || f.type === 'both')
    .map((f) => f.name);

  if (movieFeeds.length > 1) {
    catalogs.push({
      type: 'movie',
      id: 'rss-movies',
      name: 'All RSS Movies',
      extra: [
        { name: 'search', isRequired: false },
        { name: 'genre', isRequired: false, options: [...new Set(movieFeeds)] },
        { name: 'skip', isRequired: false },
      ],
    });
  }
  if (seriesFeeds.length > 1) {
    catalogs.push({
      type: 'series',
      id: 'rss-series',
      name: 'All RSS Series',
      extra: [
        { name: 'search', isRequired: false },
        { name: 'genre', isRequired: false, options: [...new Set(seriesFeeds)] },
        { name: 'skip', isRequired: false },
      ],
    });
  }

  return {
    id: 'community.rss.sources',
    version: ADDON_VERSION,
    name:
      feedCount > 0
        ? `RSS Feeds (${feedCount}) v${ADDON_VERSION}`
        : `RSS Feeds Addon v${ADDON_VERSION}`,
    description:
      'Aggregates movie and TV series sources from user-configured RSS feeds for Stremio and Nuvio.',
    resources: [
      'catalog',
      { name: 'meta', types: ['movie', 'series'], idPrefixes: ['rss:'] },
      { name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt', 'rss:'] },
    ],
    types: ['movie', 'series'],
    idPrefixes: ['tt', 'rss:'],
    catalogs,
    behaviorHints: {
      configurable: true,
      configurationRequired: feedCount === 0,
    },
  };
}

function itemMatchesType(item, type) {
  if (item.feedType === 'movie') return type === 'movie';
  if (item.feedType === 'series') return type === 'series';
  return item.inferredType === type;
}

async function getCatalog(config, { type, id, extra = {} }, deps = {}) {
  const loadFeeds = deps.fetchAllFeeds;
  if (!loadFeeds) throw new Error('fetchAllFeeds dependency is required');

  if (!config.feeds || config.feeds.length === 0) {
    return { metas: [] };
  }

  let targetFeeds = config.feeds;
  const feedMatch = id && id.match(/^rss-feed-(\d+)$/);
  if (feedMatch) {
    const idx = Number(feedMatch[1]);
    if (!config.feeds[idx]) return { metas: [] };
    targetFeeds = [config.feeds[idx]];
  } else if (id !== 'rss-movies' && id !== 'rss-series') {
    return { metas: [] };
  }

  const allItems = await loadFeeds(targetFeeds, config.cacheTtlMinutes);
  let filtered = allItems.filter((item) => itemMatchesType(item, type));

  if (extra.genre) {
    const targetFeed = extra.genre.toLowerCase();
    filtered = filtered.filter((item) => item.feedName.toLowerCase() === targetFeed);
  }

  if (extra.search) {
    const q = normalizeTitle(extra.search);
    if (q) {
      filtered = filtered.filter(
        (item) =>
          item.normalizedTitle.includes(q) ||
          normalizeTitle(item.rawTitle).includes(q)
      );
    }
  }

  if (type === 'series') {
    const seenSeries = new Set();
    filtered = filtered.filter((item) => {
      const key = item.imdbId || item.normalizedTitle || item.id;
      if (seenSeries.has(key)) return false;
      seenSeries.add(key);
      return true;
    });
  }

  const skip = Math.max(0, Number(extra.skip) || 0);
  const page = filtered.slice(skip, skip + PAGE_SIZE);

  const searchFn = deps.searchCinemeta || require('./cinemetaCore').searchCinemeta;
  const resolvedIds = await Promise.all(
    page.map(async (item) => {
      if (item.imdbId) return item.imdbId;
      if (item.cleanTitle) {
        const found = await searchFn(type, item.cleanTitle);
        if (found) return found;
      }
      return item.id;
    })
  );

  const metas = page.map((item, i) => ({
    id: resolvedIds[i],
    type,
    name: item.cleanTitle,
    poster: item.poster || undefined,
    posterShape: 'poster',
    releaseInfo: item.year ? String(item.year) : undefined,
    description: item.description || item.rawTitle,
  }));

  return { metas };
}

async function getMeta(config, { type, id }, deps = {}) {
  const loadFeeds = deps.fetchAllFeeds;
  if (!loadFeeds) throw new Error('fetchAllFeeds dependency is required');

  if (!id) {
    return { meta: null };
  }

  // Fallback: if a client asks this addon for a tt... meta, proxy Cinemeta full meta
  if (id.startsWith('tt')) {
    const fetchFull = deps.fetchCinemetaFull || require('./cinemetaCore').fetchCinemetaFull;
    const remoteMeta = await fetchFull(type, id);
    return { meta: remoteMeta || null };
  }

  if (!id.startsWith('rss:')) {
    return { meta: null };
  }

  const allItems = await loadFeeds(config.feeds, config.cacheTtlMinutes);
  const item = allItems.find((entry) => entry.id === id);
  if (!item) {
    return { meta: null };
  }

  const metaType = type || item.inferredType;
  const meta = {
    id: item.id,
    type: metaType,
    name: item.cleanTitle,
    poster: item.poster || undefined,
    posterShape: 'poster',
    releaseInfo: item.year ? String(item.year) : undefined,
    description: item.description || item.rawTitle,
  };

  if (metaType === 'series') {
    const relatedEpisodes = allItems.filter(
      (entry) =>
        itemMatchesType(entry, 'series') &&
        ((item.normalizedTitle && entry.normalizedTitle === item.normalizedTitle) ||
          entry.id === item.id)
    );

    const seenEp = new Set();
    meta.videos = relatedEpisodes
      .map((ep, idx) => ({
        id: ep.id,
        title: ep.rawTitle,
        season: ep.season || 1,
        episode: ep.episode || idx + 1,
        released: ep.pubDate || new Date().toISOString(),
      }))
      .sort((a, b) => a.season - b.season || a.episode - b.episode)
      .filter((v) => {
        const key = `${v.season}:${v.episode}:${v.id}`;
        if (seenEp.has(key)) return false;
        seenEp.add(key);
        return true;
      });
  }

  return { meta };
}

function parseStremioId(id) {
  if (!id || typeof id !== 'string') return { imdbId: null, season: null, episode: null };
  if (id.startsWith('rss:')) {
    return { rssId: id, imdbId: null, season: null, episode: null };
  }
  const parts = id.split(':');
  const imdbId = parts[0].startsWith('tt') ? parts[0].toLowerCase() : null;
  const season = parts.length >= 2 && /^\d+$/.test(parts[1]) ? Number(parts[1]) : null;
  const episode = parts.length >= 3 && /^\d+$/.test(parts[2]) ? Number(parts[2]) : null;
  return { rssId: null, imdbId, season, episode };
}

function titlesMatch(item, targetMeta) {
  if (item.imdbId && targetMeta.imdbId && item.imdbId === targetMeta.imdbId) {
    return true;
  }
  if (!item.normalizedTitle || !targetMeta.normalizedName) {
    return false;
  }
  if (item.normalizedTitle !== targetMeta.normalizedName) {
    return false;
  }
  if (
    targetMeta.type === 'movie' &&
    item.year &&
    targetMeta.year &&
    Math.abs(item.year - targetMeta.year) > 1
  ) {
    return false;
  }
  return true;
}

function formatStreamsForItem(item, includeExternalFallback) {
  const tagLine = item.tags.length > 0 ? ` [${item.tags.join(' ')}]` : '';
  const nameHeader = `RSS | ${item.feedName}`;
  const titleLine = `${item.rawTitle}${tagLine}`;
  const streams = [];

  for (const src of item.sources) {
    if (src.kind === 'torrent') {
      streams.push({
        name: nameHeader,
        title: `${titleLine}\n🧲 Torrent`,
        infoHash: src.infoHash,
        sources: src.sources && src.sources.length > 0 ? src.sources : undefined,
        behaviorHints: {
          bingeGroup: `rss-${item.feedName}`,
        },
      });
    } else if (src.kind === 'http') {
      streams.push({
        name: nameHeader,
        title: `${titleLine}\n▶ Direct Stream`,
        url: src.url,
        behaviorHints: {
          bingeGroup: `rss-${item.feedName}`,
        },
      });
    }
  }

  if (streams.length === 0 && includeExternalFallback && item.link) {
    streams.push({
      name: `${nameHeader} (Web)`,
      title: `${titleLine}\n🔗 Open Release Page`,
      externalUrl: item.link,
    });
  }

  return streams;
}

async function getStreams(config, { type, id }, deps = {}) {
  const loadFeeds = deps.fetchAllFeeds;
  const resolveCinemeta = deps.fetchCinemeta;
  if (!loadFeeds || !resolveCinemeta) {
    throw new Error('fetchAllFeeds and fetchCinemeta dependencies are required');
  }

  if (!config.feeds || config.feeds.length === 0) {
    return { streams: [] };
  }

  const parsedId = parseStremioId(id);
  const allItems = await loadFeeds(config.feeds, config.cacheTtlMinutes);

  let matchedItems = [];

  if (parsedId.rssId) {
    matchedItems = allItems.filter((item) => item.id === parsedId.rssId);
  } else if (parsedId.imdbId) {
    const targetMeta = await resolveCinemeta(type, parsedId.imdbId);
    matchedItems = allItems.filter((item) => {
      if (!itemMatchesType(item, type)) return false;

      if (type === 'series' && parsedId.season !== null && parsedId.episode !== null) {
        const episodeMatches =
          (item.season === parsedId.season && item.episode === parsedId.episode) ||
          (item.season === parsedId.season && item.episode === null);
        if (!episodeMatches) return false;
      }

      if (targetMeta) {
        return titlesMatch(item, targetMeta);
      }
      return item.imdbId === parsedId.imdbId;
    });
  }

  const streams = [];
  for (const item of matchedItems) {
    streams.push(...formatStreamsForItem(item, config.includeExternalFallback));
  }

  return { streams };
}

module.exports = {
  getManifest,
  getCatalog,
  getMeta,
  getStreams,
  parseStremioId,
  titlesMatch,
  formatStreamsForItem,
};
