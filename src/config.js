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

function base64UrlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(b64u) {
  let b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function encodeConfig(config) {
  const normalized = normalizeConfig(config);
  const json = JSON.stringify(normalized);
  return base64UrlEncode(json);
}

function decodeConfig(encoded) {
  if (!encoded || typeof encoded !== 'string') {
    return normalizeConfig(DEFAULT_CONFIG);
  }
  try {
    const json = base64UrlDecode(encoded);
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
