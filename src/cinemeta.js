const NodeCache = require('node-cache');
const { fetchCinemetaUncached } = require('./cinemetaCore');

const metaCache = new NodeCache({ stdTTL: 86400, checkperiod: 600 });

async function fetchCinemeta(type, imdbId) {
  if (!imdbId || !imdbId.startsWith('tt')) return null;
  const cacheKey = `cinemeta:${type}:${imdbId}`;
  const cached = metaCache.get(cacheKey);
  if (cached) return cached;

  const info = await fetchCinemetaUncached(type, imdbId);
  if (info) metaCache.set(cacheKey, info);
  return info;
}

module.exports = {
  fetchCinemeta,
};
