# Changelog

All notable changes to this project are documented in this file.

## [1.1.0] - 2026-12-08

### Added
- **Per-feed catalogs** (`rss-feed-0`, `rss-feed-1`, ...) in `manifest.json` and `getCatalog` so every configured RSS feed appears in Stremio and Nuvio, alongside combined `All RSS Movies` / `All RSS Series` catalogs.
- **Cinemeta search IMDb ID resolution** (`searchCinemeta`) in `getCatalog` so TV shows and movies without embedded IMDb IDs resolve to `tt...` IDs with full Cinemeta metadata and episode lists.
- **Cinemeta `meta` fallback** (`fetchCinemetaFull`) and scoped `idPrefixes` (`meta` -> `rss:`, `stream` -> `tt`, `rss:`).
- **Cloudflare Workers Free entrypoint** (`src/worker.js`, `wrangler.toml`) using `fast-xml-parser` and Edge Cache (`caches.default`).
- **Version display** (`v1.1.0`) in `/health`, `manifest.json`, and the `/configure` web UI.

### Fixed
- **Copy Manifest URL** on non-HTTPS LAN origins (`http://192.168.x.x`) by using a directly selectable `<textarea readonly>` with `execCommand('copy')` fallback.
- **TV series** `"no meta was found"` and `"no videos found for this meta"` errors.

## [1.0.0] - 2026-12-07

### Added
- Initial release of the Stremio & Nuvio RSS Feeds Addon (`src/server.js`, `public/configure.html`).
- Multi-feed `/configure` UI, `base64url` config encoding, release title/episode parser, magnet/direct stream extraction, and Docker/GHCR support.
