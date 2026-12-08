const test = require('node:test');
const assert = require('node:assert/strict');
const { encodeConfig, decodeConfig } = require('../src/config');
const { parseReleaseTitle } = require('../src/titleParser');
const { parseFeedXml, parseMagnetUri } = require('../src/rssService');
const { getManifest, getCatalog, getMeta, getStreams } = require('../src/addon');
const { createApp } = require('../src/server');

const SAMPLE_RSS = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>Sample Releases</title>
    <item>
      <title>The.Matrix.1999.1080p.BluRay.x265</title>
      <link>https://example.com/releases/the-matrix-1999</link>
      <guid>matrix-1999</guid>
      <description><![CDATA[<img src="https://example.com/matrix.jpg" /> Watch here: magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=udp://tracker.example.com:80]]></description>
    </item>
    <item>
      <title>Sample.Show.S02E05.720p.WEB-DL</title>
      <link>https://example.com/releases/sample-show-s02e05</link>
      <guid>show-s02e05</guid>
      <enclosure url="https://cdn.example.com/videos/sample-show-s02e05.mp4" type="video/mp4" length="123456" />
    </item>
    <item>
      <title>Indie.Film.2024.1080p.WEBRip</title>
      <link>https://example.com/releases/indie-film-2024</link>
      <guid>indie-2024</guid>
      <description>No direct stream embedded, webpage only.</description>
    </item>
  </channel>
</rss>`;

test('config encode/decode round-trip and validation', () => {
  const encoded = encodeConfig({
    feeds: [
      { name: 'Movies', url: 'https://example.com/feed.xml', type: 'movie' },
      { name: 'Bad', url: 'ftp://invalid.example.com/feed.xml', type: 'movie' },
    ],
    cacheTtlMinutes: 30,
    includeExternalFallback: false,
  });

  const decoded = decodeConfig(encoded);
  assert.equal(decoded.feeds.length, 1);
  assert.equal(decoded.feeds[0].name, 'Movies');
  assert.equal(decoded.cacheTtlMinutes, 30);
  assert.equal(decoded.includeExternalFallback, false);
});

test('titleParser extracts clean title, year, season, episode, and tags', () => {
  const movie = parseReleaseTitle('Dune.Part.Two.2024.2160p.WEB-DL.HEVC');
  assert.equal(movie.cleanTitle, 'Dune Part Two');
  assert.equal(movie.normalizedTitle, 'dune part two');
  assert.equal(movie.year, 2024);
  assert.equal(movie.isSeries, false);
  assert.ok(movie.tags.includes('2160P'));
  assert.ok(movie.tags.includes('HEVC'));

  const ep = parseReleaseTitle('Breaking.Bad.S03E07.1080p.BluRay');
  assert.equal(ep.cleanTitle, 'Breaking Bad');
  assert.equal(ep.season, 3);
  assert.equal(ep.episode, 7);
  assert.equal(ep.isSeries, true);
});

test('parseMagnetUri converts base32 infoHash to 40-char hex', () => {
  const parsed = parseMagnetUri(
    'magnet:?xt=urn:btih:ABCDEFGHIJKLMNOPQRSTUVWXYZ234567&tr=udp://tracker.opentrackr.org:1337'
  );
  assert.ok(parsed);
  assert.equal(parsed.infoHash.length, 40);
  assert.match(parsed.infoHash, /^[0-9a-f]{40}$/);
  assert.deepEqual(parsed.sources, ['tracker:udp://tracker.opentrackr.org:1337']);
});

test('parseFeedXml extracts magnet, enclosure, poster, and metadata', async () => {
  const feed = await parseFeedXml(SAMPLE_RSS, {
    name: 'Test Feed',
    url: 'https://example.com/feed.xml',
    type: 'both',
  });

  assert.equal(feed.items.length, 3);

  const matrix = feed.items[0];
  assert.equal(matrix.cleanTitle, 'The Matrix');
  assert.equal(matrix.year, 1999);
  assert.equal(matrix.inferredType, 'movie');
  assert.equal(matrix.poster, 'https://example.com/matrix.jpg');
  assert.equal(matrix.sources.length, 1);
  assert.equal(matrix.sources[0].kind, 'torrent');
  assert.equal(matrix.sources[0].infoHash, '0123456789abcdef0123456789abcdef01234567');

  const show = feed.items[1];
  assert.equal(show.cleanTitle, 'Sample Show');
  assert.equal(show.season, 2);
  assert.equal(show.episode, 5);
  assert.equal(show.inferredType, 'series');
  assert.equal(show.sources[0].kind, 'http');
  assert.equal(show.sources[0].url, 'https://cdn.example.com/videos/sample-show-s02e05.mp4');
});

test('addon handlers: manifest, catalog, meta, and stream matching', async () => {
  const feed = await parseFeedXml(SAMPLE_RSS, {
    name: 'Test Feed',
    url: 'https://example.com/feed.xml',
    type: 'both',
  });

  const config = {
    feeds: [{ name: 'Test Feed', url: 'https://example.com/feed.xml', type: 'both' }],
    cacheTtlMinutes: 15,
    includeExternalFallback: true,
  };

  const deps = {
    fetchAllFeeds: async () => feed.items,
    fetchCinemeta: async (type, imdbId) => {
      if (imdbId === 'tt0133093') {
        return { imdbId, name: 'The Matrix', normalizedName: 'the matrix', year: 1999, type: 'movie' };
      }
      if (imdbId === 'tt9999999') {
        return { imdbId, name: 'Sample Show', normalizedName: 'sample show', year: 2020, type: 'series' };
      }
      return null;
    },
  };

  const manifest = getManifest(config);
  assert.equal(manifest.behaviorHints.configurationRequired, false);
  assert.equal(manifest.catalogs.length, 2);

  const movieCatalog = await getCatalog(config, { type: 'movie', id: 'rss-movies', extra: {} }, deps);
  assert.equal(movieCatalog.metas.length, 2);

  const searchCatalog = await getCatalog(
    config,
    { type: 'movie', id: 'rss-movies', extra: { search: 'matrix' } },
    deps
  );
  assert.equal(searchCatalog.metas.length, 1);
  assert.equal(searchCatalog.metas[0].name, 'The Matrix');

  const metaRes = await getMeta(config, { type: 'movie', id: feed.items[0].id }, deps);
  assert.equal(metaRes.meta.name, 'The Matrix');

  const movieStreams = await getStreams(config, { type: 'movie', id: 'tt0133093' }, deps);
  assert.equal(movieStreams.streams.length, 1);
  assert.equal(movieStreams.streams[0].infoHash, '0123456789abcdef0123456789abcdef01234567');

  const epStreams = await getStreams(config, { type: 'series', id: 'tt9999999:2:5' }, deps);
  assert.equal(epStreams.streams.length, 1);
  assert.equal(epStreams.streams[0].url, 'https://cdn.example.com/videos/sample-show-s02e05.mp4');

  // Non-matching episode returns empty
  const wrongEp = await getStreams(config, { type: 'series', id: 'tt9999999:2:6' }, deps);
  assert.equal(wrongEp.streams.length, 0);
});

test('HTTP server serves manifest, catalog, stream, and configure routes', async () => {
  const feed = await parseFeedXml(SAMPLE_RSS, {
    name: 'Test Feed',
    url: 'https://example.com/feed.xml',
    type: 'both',
  });

  const app = createApp({
    fetchAllFeeds: async () => feed.items,
    fetchCinemeta: async (type, imdbId) =>
      imdbId === 'tt0133093'
        ? { imdbId, name: 'The Matrix', normalizedName: 'the matrix', year: 1999, type: 'movie' }
        : null,
  });

  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const encoded = encodeConfig({
      feeds: [{ name: 'Test Feed', url: 'https://example.com/feed.xml', type: 'both' }],
    });

    const manifestRes = await fetch(`${baseUrl}/${encoded}/manifest.json`);
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.ok(manifest.name.startsWith('RSS Feeds (1)'));
    assert.equal(manifest.version, '1.1.0');

    const streamRes = await fetch(`${baseUrl}/${encoded}/stream/movie/tt0133093.json`);
    assert.equal(streamRes.status, 200);
    const streamData = await streamRes.json();
    assert.equal(streamData.streams.length, 1);
    assert.equal(streamData.streams[0].infoHash, '0123456789abcdef0123456789abcdef01234567');

    const configPage = await fetch(`${baseUrl}/configure`);
    assert.equal(configPage.status, 200);
    const html = await configPage.text();
    assert.ok(html.includes('RSS Feeds Addon'));
  } finally {
    server.close();
  }
});

test('series catalog deduplication, multi-episode meta.videos, and tt meta fallback', async () => {
  const seriesRss = `<?xml version="1.0" encoding="UTF-8" ?>
  <rss version="2.0">
    <channel>
      <title>Series Feed</title>
      <item>
        <title>My.Show.S01E01.1080p.WEB-DL</title>
        <guid>ep1</guid>
        <enclosure url="https://cdn.example.com/ep1.mp4" type="video/mp4" />
      </item>
      <item>
        <title>My.Show.S01E02.1080p.WEB-DL</title>
        <guid>ep2</guid>
        <enclosure url="https://cdn.example.com/ep2.mp4" type="video/mp4" />
      </item>
    </channel>
  </rss>`;

  const feed = await parseFeedXml(seriesRss, {
    name: 'Series Feed',
    url: 'https://example.com/series.xml',
    type: 'series',
  });

  const config = {
    feeds: [{ name: 'Series Feed', url: 'https://example.com/series.xml', type: 'series' }],
    cacheTtlMinutes: 15,
    includeExternalFallback: true,
  };

  const manifest = getManifest(config);
  const metaResource = manifest.resources.find((r) => typeof r === 'object' && r.name === 'meta');
  const streamResource = manifest.resources.find((r) => typeof r === 'object' && r.name === 'stream');
  assert.deepEqual(metaResource.idPrefixes, ['rss:']);
  assert.deepEqual(streamResource.idPrefixes, ['tt', 'rss:']);

  const deps = {
    fetchAllFeeds: async () => feed.items,
    fetchCinemetaFull: async (type, id) => ({ id, type, name: 'Proxied Show', videos: [{ id: `${id}:1:1`, season: 1, episode: 1 }] }),
    searchCinemeta: async () => null,
  };

  const cat = await getCatalog(config, { type: 'series', id: 'rss-series', extra: {} }, deps);
  assert.equal(cat.metas.length, 1);

  const metaRes = await getMeta(config, { type: 'series', id: cat.metas[0].id }, deps);
  assert.equal(metaRes.meta.videos.length, 2);
  assert.equal(metaRes.meta.videos[0].episode, 1);
  assert.equal(metaRes.meta.videos[1].episode, 2);

  const ttMetaRes = await getMeta(config, { type: 'series', id: 'tt1234567' }, deps);
  assert.equal(ttMetaRes.meta.name, 'Proxied Show');
  assert.equal(ttMetaRes.meta.videos.length, 1);
});
