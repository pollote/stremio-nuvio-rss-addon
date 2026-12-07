const NodeCache = require('node-cache');
const { normalizeTitle } = require('./titleParser');

const metaCache = new NodeCache({ stdTTL: 86400, checkperiod: 600 });

async function fetchCinemeta(type, imdbId) {
  if (!imdbId || !imdbId.startsWith('tt')) return null;
  const cacheKey = `cinemeta:${type}:${imdbId}`;
  const cached = metaCache.get(cacheKey);
  if (cached) return cached;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    const url = `https://v3-cinemeta.strem.io/meta/${encodeURIComponent(type)}/${encodeURIComponent(imdbId)}.json`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    const meta = data && data.meta;
    if (!meta || !meta.name) return null;

    const yearMatch = String(meta.releaseInfo || meta.year || '').match(/\b(19\d{2}|20[0-3]\d)\b/);
    const info = {
      imdbId,
      name: meta.name,
      normalizedName: normalizeTitle(meta.name),
      year: yearMatch ? Number(yearMatch[1]) : null,
      type,
    };
    metaCache.set(cacheKey, info);
    return info;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  fetchCinemeta,
};
