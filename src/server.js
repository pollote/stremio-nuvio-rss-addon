const path = require('path');
const express = require('express');
const cors = require('cors');
const { decodeConfig, normalizeFeed } = require('./config');
const { fetchFeed } = require('./rssService');
const { getManifest, getCatalog, getMeta, getStreams } = require('./addon');
const { version: ADDON_VERSION } = require('../package.json');

function parseExtra(extraStr) {
  if (!extraStr || typeof extraStr !== 'string') return {};
  const params = new URLSearchParams(extraStr);
  const out = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

function createApp(deps = {}) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const configureHtmlPath = path.join(__dirname, '..', 'public', 'configure.html');

  app.get('/', (req, res) => {
    res.redirect('/configure');
  });

  app.get(['/configure', '/:config/configure'], (req, res) => {
    res.sendFile(configureHtmlPath);
  });

  app.get(['/manifest.json', '/:config/manifest.json'], (req, res) => {
    const config = decodeConfig(req.params.config);
    res.json(getManifest(config));
  });

  app.get(
    [
      '/catalog/:type/:id.json',
      '/catalog/:type/:id/:extra.json',
      '/:config/catalog/:type/:id.json',
      '/:config/catalog/:type/:id/:extra.json',
    ],
    async (req, res) => {
      try {
        const config = decodeConfig(req.params.config);
        const extra = parseExtra(req.params.extra);
        const result = await getCatalog(
          config,
          { type: req.params.type, id: req.params.id, extra },
          deps
        );
        res.json(result);
      } catch (err) {
        res.status(500).json({ metas: [], error: err.message });
      }
    }
  );

  app.get(['/meta/:type/:id.json', '/:config/meta/:type/:id.json'], async (req, res) => {
    try {
      const config = decodeConfig(req.params.config);
      const result = await getMeta(
        config,
        { type: req.params.type, id: req.params.id },
        deps
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({ meta: null, error: err.message });
    }
  });

  app.get(['/stream/:type/:id.json', '/:config/stream/:type/:id.json'], async (req, res) => {
    try {
      const config = decodeConfig(req.params.config);
      const result = await getStreams(
        config,
        { type: req.params.type, id: req.params.id },
        deps
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({ streams: [], error: err.message });
    }
  });

  app.post('/api/test-feed', async (req, res) => {
    const feed = normalizeFeed(req.body);
    if (!feed) {
      return res.status(400).json({ ok: false, error: 'Invalid HTTP/HTTPS RSS feed URL.' });
    }
    try {
      const result = await fetchFeed(feed, 1);
      const playableCount = result.items.filter((i) => i.sources.length > 0).length;
      return res.json({
        ok: true,
        title: result.title,
        totalItems: result.items.length,
        playableItems: playableCount,
        sample: result.items.slice(0, 5).map((i) => ({
          title: i.cleanTitle,
          rawTitle: i.rawTitle,
          type: i.inferredType,
          sourcesCount: i.sources.length,
        })),
      });
    } catch (err) {
      return res.status(502).json({ ok: false, error: err.message });
    }
  });

  app.get('/health', (req, res) => {
    res.json({ ok: true, version: ADDON_VERSION });
  });

  return app;
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 7000;
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`Stremio / Nuvio RSS Addon listening on http://127.0.0.1:${PORT}`);
    console.log(`Configure UI: http://127.0.0.1:${PORT}/configure`);
    console.log(`Manifest URL: http://127.0.0.1:${PORT}/manifest.json`);
  });
}

module.exports = { createApp, parseExtra };
