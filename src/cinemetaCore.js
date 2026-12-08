const { normalizeTitle } = require('./titleParser');

async function fetchCinemetaFull(type, imdbId) {
  if (!imdbId || !imdbId.startsWith('tt')) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    const url = `https://v3-cinemeta.strem.io/meta/${encodeURIComponent(type)}/${encodeURIComponent(imdbId)}.json`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.meta ? data.meta : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchCinemetaUncached(type, imdbId) {
  const meta = await fetchCinemetaFull(type, imdbId);
  if (!meta || !meta.name) return null;

  const yearMatch = String(meta.releaseInfo || meta.year || '').match(/\b(19\d{2}|20[0-3]\d)\b/);
  return {
    imdbId,
    name: meta.name,
    normalizedName: normalizeTitle(meta.name),
    year: yearMatch ? Number(yearMatch[1]) : null,
    type,
  };
}

async function searchCinemeta(type, query) {
  if (!query || typeof query !== 'string') return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);

  try {
    const url = `https://v3-cinemeta.strem.io/catalog/${encodeURIComponent(type)}/top/search=${encodeURIComponent(query)}.json`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    const metas = Array.isArray(data?.metas) ? data.metas : [];
    if (metas.length === 0) return null;

    const normQuery = normalizeTitle(query);
    const exact = metas.find((m) => normalizeTitle(m.name) === normQuery);
    const best = exact || metas[0];
    return best && best.id && best.id.startsWith('tt') ? best.id : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  fetchCinemetaFull,
  fetchCinemetaUncached,
  searchCinemeta,
};
