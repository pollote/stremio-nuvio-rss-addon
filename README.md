# RSS Feeds Addon for Stremio & Nuvio

A configurable Stremio & Nuvio addon that aggregates movie and TV series sources from any number of user-provided RSS/Atom feeds.

## What It Does

1. **Multi-Feed Configuration (`/configure`)**: Add, test, and remove as many RSS/Atom feeds as you want, specifying whether each feed contains `Movies & Series`, `Movies Only`, or `Series Only`.
2. **Automatic Stream & Metadata Extraction**:
   - Extracts **direct video URLs** (`<enclosure>`, `<media:content>`, `.mp4`, `.mkv`, `.m3u8`, `.webm`, etc.).
   - Extracts **magnet links / InfoHashes** (automatically converting 32-char base32 hashes to 40-char hex and preserving tracker URLs).
   - Extracts **posters/thumbnails** and optional **release page fallback** links (`externalUrl`) when no direct/magnet stream is embedded.
   - Parses release titles to extract clean title, release year, season/episode (`S01E02`, `1x02`), quality/codec tags (`2160p`, `1080p`, `HEVC`, `WEB-DL`), and IMDb IDs (`tt...`).
3. **Stremio & Nuvio Integration**:
   - **Catalogs**: Exposes `RSS Movies` and `RSS Series` catalogs with search, feed-name filtering, and pagination.
   - **Stream Matching**: When you open a movie or episode in Stremio or Nuvio, the addon resolves the IMDb ID (`tt...` or `tt...:season:episode`) via Cinemeta and matches it against items in your configured RSS feeds.
   - **Stateless URL Config**: Your feed list and settings are encoded directly into the addon's `/:config/manifest.json` URL, so no external database is required.

---

## Deploy with Docker (via GitHub)

This repository includes a `Dockerfile`, `docker-compose.yml`, and a GitHub Actions workflow (`.github/workflows/docker-publish.yml`) that automatically builds and publishes a Docker image to **GitHub Container Registry (`ghcr.io`)** on every push to `main`.

### Option 1: Pull & Run the Prebuilt Image from GitHub (`ghcr.io`)

Once the GitHub Actions workflow completes, your image is available at `ghcr.io/pollote/stremio-nuvio-rss-addon:latest`:

```bash
docker run -d \
  --name stremio-nuvio-rss-addon \
  -p 7000:7000 \
  --restart unless-stopped \
  ghcr.io/pollote/stremio-nuvio-rss-addon:latest
```

*(Note: If the repository is private or the package is private on GitHub, either set the package visibility to **Public** under GitHub → Packages → Package settings, or run `docker login ghcr.io` first.)*

### Option 2: Deploy with Docker Compose

Clone the repository and run:

```bash
git clone https://github.com/pollote/stremio-nuvio-rss-addon.git
cd stremio-nuvio-rss-addon
docker compose up -d
```

### Option 3: One-Click Cloud Hosting from GitHub (Render / Railway / Koyeb / Fly.io)

Because the repo contains a `Dockerfile` and exposes `PORT` (default `7000`) with a `/health` endpoint:
1. Connect your GitHub repository (`pollote/stremio-nuvio-rss-addon`) to **Render**, **Railway**, **Koyeb**, or **Fly.io**.
2. Choose **Docker** as the build/runtime method.
3. Deploy — the platform will automatically build the `Dockerfile` and give you an `https://...` URL.

> **Important for Stremio Web & Nuvio:** Mobile/web clients (like Stremio Web and Nuvio) usually require an **HTTPS** URL if hosted remotely, or `http://127.0.0.1:7000` / your LAN IP if running locally on the same network.

### Option 4: Deploy on Cloudflare Workers (Free Tier)

This repository also includes a full **Cloudflare Workers** entrypoint (`src/worker.js` + `wrangler.toml`) using `fast-xml-parser` and Cloudflare's Edge Cache API (`caches.default`), with all features preserved (configure UI, multi-feed support, catalogs, Cinemeta matching, magnet/direct streams, and `/api/test-feed`):

1. **Via CLI (`wrangler`)**:
   ```bash
   git clone https://github.com/pollote/stremio-nuvio-rss-addon.git
   cd stremio-nuvio-rss-addon
   npm install
   npx wrangler login
   npx wrangler deploy
   ```
2. **Via Cloudflare Dashboard (GitHub Auto-Deploy)**:
   - In the Cloudflare Dashboard, go to **Workers & Pages** → **Create** → **Import a repository**.
   - Select `pollote/stremio-nuvio-rss-addon`.
   - Deploy command: `npx wrangler deploy`.
   - You will get an `https://stremio-nuvio-rss-addon.<your-subdomain>.workers.dev` URL, plus your custom subdomain (`https://rss.calcarte.com`) if configured below.

#### Adding a Custom Subdomain on `calcarte.com` (e.g. `rss.calcarte.com`)

`wrangler.toml` is pre-configured with:
```toml
routes = [
  { pattern = "rss.calcarte.com", custom_domain = true }
]
```
When `calcarte.com` is in the same Cloudflare account, `npx wrangler deploy` automatically creates the DNS record and SSL certificate for `https://rss.calcarte.com`.

You can also add or change the subdomain anytime in the **Cloudflare Dashboard**:
1. Go to **Workers & Pages** → **`stremio-nuvio-rss-addon`** → **Settings** → **Domains & Routes**.
2. Click **Add** → **Custom Domain**.
3. Enter your subdomain (e.g. `rss.calcarte.com` or `stremio.calcarte.com`) and click **Add domain**.
4. Cloudflare automatically provisions the proxied DNS record and TLS certificate (usually active within 1–2 minutes).
5. Open `https://rss.calcarte.com/configure` to add your RSS feeds and install the addon in **Stremio** or **Nuvio**.

*(If you also want to point a subdomain to a **Docker** server instead of Cloudflare Workers, go to **DNS → Records** in Cloudflare for `calcarte.com`, add an **A** record for `rss` pointing to your server IP, and keep Proxy status **Proxied** with SSL/TLS mode set to **Full**.)*

> **Free-tier notes:** Cloudflare Workers Free has a 10 ms CPU limit per request and 50 `fetch()` subrequests per invocation. Most setups (1–5 RSS feeds) run well within this, and Edge Cache (`caches.default`) avoids re-parsing feeds on every request. If any RSS site blocks Cloudflare Worker IPs, use one of the Docker hosting options above.

---

## How to Configure & Install in Stremio or Nuvio

1. Open `http://localhost:7000/configure` (or `https://your-deployed-domain/configure`).
2. Add one or more RSS feed URLs and click **Test** to verify items and playable streams are parsed.
3. Click **Install in Stremio**, or click **Copy Manifest URL** and paste it into **Nuvio** or **Stremio**'s Addon Manager.
4. To add more feeds later, click the **Configure** button on the addon inside Stremio/Nuvio (or reopen `/configure`) and reinstall/update the addon URL.

---

## Local Development (Without Docker)

```bash
npm install
npm start
```

Run tests:

```bash
npm test
```
