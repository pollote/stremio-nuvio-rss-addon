import configureHtml from '../public/configure.html';
import pkg from '../package.json';
import { decodeConfig, normalizeFeed } from './config.js';
import { fetchFeedUncached } from './rssCore.js';
import { fetchCinemetaUncached } from './cinemetaCore.js';
import { getManifest, getCatalog, getMeta, getStreams } from './addonCore.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function parseExtra(extraStr) {
  if (!extraStr) return {};
  const params = new URLSearchParams(extraStr);
  const out = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

async function withEdgeCache(cacheKeyUrl, ttlSeconds, ctx, producer) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheReq = new Request(cacheKeyUrl, { method: 'GET' });

  if (cache) {
    const hit = await cache.match(cacheReq);
    if (hit) {
      return await hit.json();
    }
  }

  const value = await producer();
  if (cache && value !== null && value !== undefined) {
    const res = new Response(JSON.stringify(value), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${ttlSeconds}`,
      },
    });
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(cache.put(cacheReq, res));
    } else {
      await cache.put(cacheReq, res);
    }
  }
  return value;
}

function createWorkerDeps(ctx) {
  return {
    fetchAllFeeds: async (feeds, ttlMinutes = 15) => {
      if (!Array.isArray(feeds) || feeds.length === 0) return [];
      const ttlSeconds = Math.max(60, (Number(ttlMinutes) || 15) * 60);
      const results = await Promise.allSettled(
        feeds.map((feed) =>
          withEdgeCache(
            `https://rss-cache.local/feed?url=${encodeURIComponent(feed.url)}&type=${encodeURIComponent(feed.type)}&name=${encodeURIComponent(feed.name)}`,
            ttlSeconds,
            ctx,
            () => fetchFeedUncached(feed)
          )
        )
      );
      const items = [];
      for (const res of results) {
        if (res.status === 'fulfilled' && Array.isArray(res.value?.items)) {
          items.push(...res.value.items);
        }
      }
      return items;
    },
    fetchCinemeta: async (type, imdbId) => {
      if (!imdbId || !imdbId.startsWith('tt')) return null;
      return withEdgeCache(
        `https://cinemeta-cache.local/meta/${encodeURIComponent(type)}/${encodeURIComponent(imdbId)}`,
        86400,
        ctx,
        () => fetchCinemetaUncached(type, imdbId)
      );
    },
  };
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === '/' && request.method === 'GET') {
      return Response.redirect(`${url.origin}/configure`, 302);
    }

    if (pathname === '/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, runtime: 'cloudflare-worker', version: pkg.version });
    }

    if (pathname === '/api/test-feed' && request.method === 'POST') {
      try {
        const body = await request.json();
        const feed = normalizeFeed(body);
        if (!feed) {
          return jsonResponse({ ok: false, error: 'Invalid HTTP/HTTPS RSS feed URL.' }, 400);
        }
        const result = await fetchFeedUncached(feed);
        const playableCount = result.items.filter((i) => i.sources.length > 0).length;
        return jsonResponse({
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
        return jsonResponse({ ok: false, error: err.message }, 502);
      }
    }

    const segments = pathname.split('/').filter(Boolean);

    // /configure or /:config/configure
    if (
      request.method === 'GET' &&
      ((segments.length === 1 && segments[0] === 'configure') ||
        (segments.length === 2 && segments[1] === 'configure'))
    ) {
      return new Response(configureHtml, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          ...CORS_HEADERS,
        },
      });
    }

    // /manifest.json or /:config/manifest.json
    if (
      request.method === 'GET' &&
      ((segments.length === 1 && segments[0] === 'manifest.json') ||
        (segments.length === 2 && segments[1] === 'manifest.json'))
    ) {
      const configStr = segments.length === 2 ? segments[0] : undefined;
      const config = decodeConfig(configStr);
      return jsonResponse(getManifest(config));
    }

    // Determine optional /:config prefix for /catalog, /meta, /stream
    let configStr;
    let routeSegments = segments;
    if (
      segments.length >= 4 &&
      ['catalog', 'meta', 'stream'].includes(segments[1])
    ) {
      configStr = segments[0];
      routeSegments = segments.slice(1);
    }

    const config = decodeConfig(configStr);
    const deps = createWorkerDeps(ctx);

    try {
      // /catalog/:type/:id.json or /catalog/:type/:id/:extra.json
      if (request.method === 'GET' && routeSegments[0] === 'catalog') {
        if (routeSegments.length === 3 && routeSegments[2].endsWith('.json')) {
          const type = decodeURIComponent(routeSegments[1]);
          const id = decodeURIComponent(routeSegments[2].slice(0, -5));
          return jsonResponse(await getCatalog(config, { type, id, extra: {} }, deps));
        }
        if (routeSegments.length === 4 && routeSegments[3].endsWith('.json')) {
          const type = decodeURIComponent(routeSegments[1]);
          const id = decodeURIComponent(routeSegments[2]);
          const extra = parseExtra(decodeURIComponent(routeSegments[3].slice(0, -5)));
          return jsonResponse(await getCatalog(config, { type, id, extra }, deps));
        }
      }

      // /meta/:type/:id.json
      if (
        request.method === 'GET' &&
        routeSegments[0] === 'meta' &&
        routeSegments.length === 3 &&
        routeSegments[2].endsWith('.json')
      ) {
        const type = decodeURIComponent(routeSegments[1]);
        const id = decodeURIComponent(routeSegments[2].slice(0, -5));
        return jsonResponse(await getMeta(config, { type, id }, deps));
      }

      // /stream/:type/:id.json
      if (
        request.method === 'GET' &&
        routeSegments[0] === 'stream' &&
        routeSegments.length === 3 &&
        routeSegments[2].endsWith('.json')
      ) {
        const type = decodeURIComponent(routeSegments[1]);
        const id = decodeURIComponent(routeSegments[2].slice(0, -5));
        return jsonResponse(await getStreams(config, { type, id }, deps));
      }
    } catch (err) {
      return jsonResponse({ error: err.message }, 500);
    }

    return jsonResponse({ error: 'Not found' }, 404);
  },
};
