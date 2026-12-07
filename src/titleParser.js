const QUALITY_PATTERNS = [
  '2160p',
  '4k',
  '1080p',
  '720p',
  '480p',
  'hdr10\\+?',
  'hdr',
  'dv',
  'dolby[.\\s_-]?vision',
  'remux',
  'bluray',
  'bdrip',
  'brrip',
  'web[.\\s_-]?dl',
  'webrip',
  'hdtv',
  'x265',
  'h\\.?265',
  'hevc',
  'x264',
  'h\\.?264',
  'av1',
  'aac',
  'ac3',
  'dts',
  'atmos',
];

const QUALITY_REGEX = new RegExp(`\\b(${QUALITY_PATTERNS.join('|')})\\b`, 'gi');
const IMDB_REGEX = /\b(tt\d{7,8})\b/i;

function normalizeTitle(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractImdbId(text) {
  if (!text || typeof text !== 'string') return null;
  const match = text.match(IMDB_REGEX);
  return match ? match[1].toLowerCase() : null;
}

function parseReleaseTitle(rawTitle) {
  const input = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (!input) {
    return {
      rawTitle: '',
      cleanTitle: '',
      normalizedTitle: '',
      year: null,
      season: null,
      episode: null,
      isSeries: false,
      tags: [],
      imdbId: null,
    };
  }

  const imdbId = extractImdbId(input);

  // Extract tags (resolution, codec, source)
  const tagMatches = input.match(QUALITY_REGEX) || [];
  const tags = [...new Set(tagMatches.map((t) => t.toUpperCase().replace(/[._-]/g, '')))];

  // Detect episode pattern: S01E02, S1E2, 1x02, Season 1 Episode 2
  let season = null;
  let episode = null;
  let cutIndex = input.length;

  const seMatch = input.match(/\bS(\d{1,2})[.\s_-]?E(\d{1,3})\b/i);
  const altSeMatch = input.match(/\b(\d{1,2})x(\d{2,3})\b/i);
  const longSeMatch = input.match(/\bSeason\s*(\d{1,2})\s*Episode\s*(\d{1,3})\b/i);
  const seasonOnlyMatch = input.match(/\bS(\d{1,2})\b/i);

  if (seMatch) {
    season = Number(seMatch[1]);
    episode = Number(seMatch[2]);
    cutIndex = Math.min(cutIndex, seMatch.index);
  } else if (altSeMatch) {
    season = Number(altSeMatch[1]);
    episode = Number(altSeMatch[2]);
    cutIndex = Math.min(cutIndex, altSeMatch.index);
  } else if (longSeMatch) {
    season = Number(longSeMatch[1]);
    episode = Number(longSeMatch[2]);
    cutIndex = Math.min(cutIndex, longSeMatch.index);
  } else if (seasonOnlyMatch) {
    season = Number(seasonOnlyMatch[1]);
    cutIndex = Math.min(cutIndex, seasonOnlyMatch.index);
  }

  // Detect release year (1920-2035), prefer one after title start
  let year = null;
  const yearMatches = [...input.matchAll(/(?:^|[.\s(\[-])((?:19\d{2}|20[0-3]\d))(?:$|[.\s)\]-])/g)];
  if (yearMatches.length > 0) {
    // Pick the last year match before quality tags or first reasonable year after index 0
    const candidate = yearMatches.find((m) => m.index > 0) || yearMatches[0];
    year = Number(candidate[1]);
    if (candidate.index > 0) {
      cutIndex = Math.min(cutIndex, candidate.index);
    }
  }

  // Also cut at first quality tag if it appears before current cutIndex
  const firstTagMatch = input.match(QUALITY_REGEX);
  if (firstTagMatch && firstTagMatch.index > 0) {
    cutIndex = Math.min(cutIndex, firstTagMatch.index);
  }

  let titlePart = input.slice(0, cutIndex);
  titlePart = titlePart
    .replace(/[\[\(].*?[\]\)]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/[-:]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!titlePart) {
    titlePart = input.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  return {
    rawTitle: input,
    cleanTitle: titlePart,
    normalizedTitle: normalizeTitle(titlePart),
    year,
    season,
    episode,
    isSeries: season !== null || episode !== null,
    tags,
    imdbId,
  };
}

module.exports = {
  normalizeTitle,
  extractImdbId,
  parseReleaseTitle,
};
