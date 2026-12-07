const DEFAULT_CONFIG = {
  feeds: [],
  cacheTtlMinutes: 15,
  includeExternalFallback: true,
};

function isValidHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeFeed(feed, index = 0) {
  if (!feed || typeof feed !== 'object') return null;
  const rawUrl = typeof feed.url === 'string' ? feed.url.trim() : '';
  if (!isValidHttpUrl(rawUrl)) return null;

  const allowedTypes = new Set(['movie', 'series', 'both']);
  const type = allowedTypes.has(feed.type) ? feed.type : 'both';

  let name = typeof feed.name === 'string' ? feed.name.trim() : '';
  if (!name) {
    try {
      const u = new URL(rawUrl);
      name = u.hostname.replace(/^www\./, '');
    } catch {
      name = `Feed ${index + 1}`;
    }
  }

  return {
    name,
    url: rawUrl,
    type,
  };
}

function normalizeConfig(input) {
  if (!input || typeof input !== 'object') {
    return { ...DEFAULT_CONFIG, feeds: [] };
  }

  const feeds = Array.isArray(input.feeds)
    ? input.feeds.map((f, idx) => normalizeFeed(f, idx)).filter(Boolean)
    : [];

  const ttlNum = Number(input.cacheTtlMinutes);
  const cacheTtlMinutes =
    Number.isFinite(ttlNum) && ttlNum >= 1 && ttlNum <= 1440
      ? Math.round(ttlNum)
      : DEFAULT_CONFIG.cacheTtlMinutes;

  const includeExternalFallback =
    typeof input.includeExternalFallback === 'boolean'
      ? input.includeExternalFallback
      : DEFAULT_CONFIG.includeExternalFallback;

  return {
    feeds,
    cacheTtlMinutes,
    includeExternalFallback,
  };
}

function encodeConfig(config) {
  const normalized = normalizeConfig(config);
  const json = JSON.stringify(normalized);
  return Buffer.from(json, 'utf8').toString('base64url');
}

function decodeConfig(encoded) {
  if (!encoded || typeof encoded !== 'string') {
    return normalizeConfig(DEFAULT_CONFIG);
  }
  try {
    const json = Buffer.from(encoded, 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    return normalizeConfig(parsed);
  } catch {
    return normalizeConfig(DEFAULT_CONFIG);
  }
}

module.exports = {
  DEFAULT_CONFIG,
  isValidHttpUrl,
  normalizeFeed,
  normalizeConfig,
  encodeConfig,
  decodeConfig,
};
