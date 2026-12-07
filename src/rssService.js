const NodeCache = require('node-cache');
const { parseMagnetUri, parseFeedXml, fetchFeedUncached } = require('./rssCore');

const feedCache = new NodeCache({ stdTTL: 900, checkperiod: 120 });

async function fetchFeed(feedMeta, ttlMinutes = 15) {
  const cacheKey = `feed:${feedMeta.url}`;
  const cached = feedCache.get(cacheKey);
  if (cached) return cached;

  const result = await fetchFeedUncached(feedMeta);
  feedCache.set(cacheKey, result, ttlMinutes * 60);
  return result;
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
