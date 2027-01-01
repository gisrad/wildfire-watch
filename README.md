# Wildfire Watch · Sentinel Api v2.0

**Indonesia wildfire & peatland hotspot monitor powered by NASA FIRMS VIIRS 375 m — featuring a dual-theme broadsheet editorial UI (Obsidian / Warm Newsprint), suspected stationary thermal source flagging (PLTU, smelters, gas flares, kilns, active volcano craters), native SVG activity chart, viewport filtering, CSV/GeoJSON export, command palette, and a hardened Cloudflare Worker.**

[![CI](https://github.com/gisrad/wildfire-watch/actions/workflows/ci.yml/badge.svg)](https://github.com/gisrad/wildfire-watch/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live_Map-fire.transbulent.id-ffb000?style=flat-square&logo=cloudflare&logoColor=12130e)](https://fire.transbulent.id/)
[![NASA FIRMS](https://img.shields.io/badge/Data-NASA_FIRMS_VIIRS_375m-ff5a1f?style=flat-square)](https://firms.modaps.eosdis.nasa.gov/)
[![Stack](https://img.shields.io/badge/Stack-Astro_5_+_MapLibre_GL_v5-1e293b?style=flat-square)](https://maplibre.org/)
[![Edge](https://img.shields.io/badge/Edge-Cloudflare_Workers_+_D1-f38020?style=flat-square&logo=cloudflareworkers&logoColor=white)](https://workers.cloudflare.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=flat-square)](LICENSE)

![Sentinel Api v2.0 Obsidian desktop view over Indonesia](docs/preview-desktop.png)

<details>
<summary>Warm Newsprint theme (Replay Kalteng 2019) &amp; mobile layout previews</summary>

![Sentinel Api v2.0 Warm Newsprint desktop view with Kalteng 2019 replay and SVG activity chart](docs/preview-newsprint.png)

<p align="center">
  <img src="docs/preview-mobile.png" alt="Sentinel Api v2.0 mobile layout over Indonesia" width="340" />
</p>

</details>

---

## Why This Exists

Raw satellite thermal anomaly feeds over Indonesia routinely conflate **active vegetation and peatland fires (*kebakaran hutan dan lahan / karhutla*)** with **stationary industrial heat sources** (captive coal-fired power plants / PLTU, nickel & alumina smelters in Morowali, Weda Bay, Konawe, and Obi, upstream oil & gas flare stacks, cement kilns, pulp mills) as well as **active volcanic craters**.

On humid or non-peak fire days, stationary industrial infrastructure and degassing lava domes can dominate raw VIIRS hotspot counts, obscuring early-stage peatland ignitions. **Wildfire Watch (`Sentinel Api`)** flags likely stationary sources before rendering counts, clusters, or lists.

> **Important caveats**: A hotspot is a satellite thermal detection, **not** a confirmed fire, and one fire can be detected multiple times across passes or satellites. Suomi NPP is **not** ingested or shown in live mode — it appears only in the offline Kalteng 2019 replay archive. Fire Radiative Power (`FRP`, MW) is shown per detection (or as the maximum per detection in a cluster detail) and is **never** summed across passes into an MW total.

---

## What's New in v2.0

| Area | Capability |
|---|---|
| **Dual-Theme Broadsheet UI** | Instant switch between **Obsidian** (dark) and **Warm Newsprint** (light) with synchronized MapLibre basemap palettes (`World_Dark_Gray` ↔ `World_Light_Gray` + `/api/tiles/*` failover proxy) and persisted `localStorage` preference. |
| **Editorial Typography** | Self-hosted `Newsreader`, `Schibsted Grotesk`, and `IBM Plex Mono` (`WOFF2`, strict `font-src 'self'`). Zero inline `style=""` attributes and zero emojis in `src/`. |
| **Command Palette (`Ctrl+K` / `/`)** | Keyboard-driven quick navigation across the 6 Indonesian regions, theme toggle, live/replay mode switch, 3D terrain toggle, and data exports. |
| **Native SVG Activity Chart** | Client-side time-series histogram (`#activity-chart`) separating candidate vegetation/peat detections from suspected stationary detections over the active window. |
| **Viewport Filter & Export** | Toggle `#filter-bbox` to restrict counts/charts/lists to the current map extent, and export visible detections directly as **CSV** or **GeoJSON** (`src/scripts/export-fire.js`). |
| **Hardened Edge Worker** | Rejects common scanner probe paths (`/.env`, `/.git`, `/wp-admin`, etc.) with `404` + `no-store`; enforces `X-Frame-Options: DENY`, `COOP`/`CORP: same-origin`, strict `CSP`, and atomic `Cache-Control` per content type. |
| **Automated Quality Gates** | CI runs `check:security`, `check:ui` (fonts, inline styles, FIRMS link, forbidden terms, emoji check), `node --test tests/worker.test.mjs`, and `astro build`. |

---

## Key Capabilities

- **VIIRS 375 m NRT Ingestion (NOAA-20 + NOAA-21)**: A Cloudflare Worker cron (`*/30 * * * *`) pulls NRT thermal detections from `VIIRS_NOAA20_NRT` and `VIIRS_NOAA21_NRT` over Indonesia (`94.0°E–141.02°E`, `11.5°S–6.5°N`) into Cloudflare D1 (7-day retention).
- **Read-Only API & Honest Health States**: Only the cron `scheduled` handler ingests, guarded by a D1 lease (`meta.scheduled_ingest_lease`, 20 min expiry, random owner token). `GET`/`HEAD` on `/api/hotspots` and `/api/status` never call FIRMS, never write to D1, and never claim the lease; responses carry `health` (`state`, `checked_at`, `last_good_at`, `last_check_failed`, `sources`). Stale, partial, empty, or unavailable databases are reported explicitly — never silently collapsed into zero detections.
- **Suspected Stationary Source Flagging**: Separates candidate vegetation/peatland detections (`karhutla`) from suspected stationary sources (`#5cc8ff` / `#0369a1` rings for sites near catalogued facilities or repeating cells) and active volcano craters (`#e879f9` / `#9333ea` rings).
- **Cross-Border Territory Exclusion**: Geometric border filter (`isForeignTerritory`) excludes adjacent Malaysian, Singaporean, Bruneian, Timor-Leste, and Papua New Guinean detections inside the bounding box.
- **Hydrological Peatland Awareness (`GAMBUT`)**: Cross-references detections against 7 macro peatland corridors (`PEAT_CORRIDORS`) and disables Tier 2 repeating-cell suppression inside peatland corridors so multi-day subterranean peat smoldering is never muted.
- **Historical Peat Megafire Replay (`Kalteng 2019`)**: Bundles **`43,786`** archival VIIRS 375 m detections across Pulang Pisau – Palangka Raya (`1–20 September 2019`), interactive 48-hour sliding window scrubber, and SVG FRP sparkline — running 100% locally with zero API keys.
- **Resilient Map Loading & 3D Terrain**: Fetches data first and imports MapLibre GL v5 lazily; detection lists and detail dialogs keep working without WebGL or when external tiles fail. Optional 3D terrain (AWS Terrarium RGB DEM with atmospheric sky fog) and Esri World Imagery reference layer are toggleable.
- **Mobile-Safe FIRMS Attribution**: The official [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/map/) verification link remains visible even when the mobile bottom sheet is collapsed.

---

## Scientific Methodology & Limitations

### 1. Two-Tier Thermal Source Classification (`src/scripts/thermal-sites.js`)

| Tier | Mechanism | Scope & Criteria | Output Category |
|---|---|---|---|
| **Tier 1** | Coordinate catalog (`THERMAL_SITES`) | **74** industrial/energy sites (smelters, PLTU coal stations, oil & gas flares, coal mines, cement kilns, pulp mills) and **26** PVMBG active volcanoes with site-specific buffer radii (`2.5–7.5 km`). | `industri` or `vulkanik` |
| **Tier 2** | 7-day SQLite spatiotemporal persistence (`queryPersistentCells` + `classifyThermalPoint`) | Uncatalogued `0.02°` (~2.2 km) grid cells with **`≥ 2` distinct days**, **`≥ 4` distinct orbital passes**, **`≥ 60%` nighttime detections**, and spatial spread **`≤ 1.8 km`** (prefiltered in D1 SQL). **Disabled inside `PEAT_CORRIDORS`**. | `industri` (`Termal Tetap`) |
| **Default** | Remaining Indonesian detections | Vegetation, agricultural burning, forest/plantation fire, and peatland corridors. | `karhutla` (`Lahan / Hutan` or `Lahan Gambut`) |

Both tiers are heuristics: they mark a detection as a *suspected* stationary source, not proof of the source of any detection.

### 2. Known Scientific & Operational Limitations

1. **Pixel Footprint Mixing (375 m I-Band)**: Individual VIIRS I-band pixels cover ~375 m at nadir and widen toward swath edges; vegetation fires near industrial radii may receive industrial context flags.
2. **Cloud & Dense Haze Attenuation**: Thick cumulonimbus clouds and opaque smoke plumes attenuate optical/infrared detections.
3. **Indicative Peatland Boundaries**: `PEAT_CORRIDORS` covers 7 macro basins for fast classification and does not replace official polygon delineations from KLHK / BRGM.
4. **Tier 2 Uncatalogued Biomass Kilns**: Stationary kilns operating across multiple nights outside peatland corridors may be flagged as `Termal Tetap`.
5. **Subterranean Smoldering Underestimation**: Low-temperature deep peat smoldering beneath intact canopy can fall below satellite NRT thresholds.
6. **Duplicate Detections & FRP**: One fire can appear across multiple passes and both satellites. FRP is reported per detection (or max per detection inside a cluster detail) and is never summed into an MW total.
7. **Ingest Latency**: Data lags by FIRMS NRT latency, the 30-minute cron schedule, and the 300 s edge cache.

---

## Architecture

```mermaid
flowchart LR
    FIRMS["NASA FIRMS EOSDIS (VIIRS NOAA-20 / NOAA-21 NRT)"] -->|"*/30 Cron + D1 Lease"| Worker["Cloudflare Worker (worker/index.js)"]
    Worker -->|"Parameterized Batch & Border Filter"| D1[("Cloudflare D1 SQLite (7-Day Window)")]
    D1 -->|"Hotspots + 0.02° Persistence Cells (read-only GET)"| Worker
    Worker -->|"Health + 300s Cache API + CSP + /api/tiles/*"| Browser["Astro 5 + lazy MapLibre GL v5 (Obsidian / Newsprint)"]
    Static["Bundled Replay JSON (43,786 Kalteng 2019 Pts)"] --> Browser
```

**Security Highlights** (see [SECURITY.md](SECURITY.md)):
- `FIRMS_MAP_KEY` lives exclusively as a Cloudflare Worker Secret; `GET`/`HEAD` requests never touch upstream FIRMS.
- Scanner probes (`/.env`, `/.git`, `/wp-admin`, etc.) return `404` with `Cache-Control: no-store`.
- Strict `CSP` with `font-src 'self'`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `COOP`/`CORP: same-origin`, `Permissions-Policy` disabling geolocation/camera/microphone, and `X-Robots-Tag: noindex` on `/api/*`.
- All D1 queries use parameterized `.bind(...)` statements.

---

## Quickstart

### 1. Local Frontend + Offline Replay (Zero API Keys Required)

```bash
git clone https://github.com/gisrad/wildfire-watch.git
cd wildfire-watch
npm ci
npm run dev
```

Open `http://127.0.0.1:4324/` and switch to **Replay · Kalteng 2019** to explore all `43,786` historical detections locally.

### 2. Verification Gates

```bash
npm run check:security
npm run check:ui
npm test
npm run build
```

### 3. Production Deployment on Cloudflare Workers + D1

1. Copy the sanitized Wrangler template:
   ```bash
   cp wrangler.toml.example wrangler.toml
   ```
   *(Keep `wrangler.toml` untracked so your `account_id` and `database_id` stay private.)*
2. Provision D1 and apply `worker/schema.sql`:
   ```bash
   npx wrangler d1 create wildfire-watch
   # Paste the returned database_id into wrangler.toml
   npx wrangler d1 execute wildfire-watch --remote --file=worker/schema.sql
   ```
3. Configure your NASA FIRMS MAP Key ([request a key](https://firms.modaps.eosdis.nasa.gov/api/map_key/)):
   ```bash
   npx wrangler secret put FIRMS_MAP_KEY
   ```
4. Keep `[triggers] crons = ["*/30 * * * *"]` in `wrangler.toml`. Only the scheduled handler ingests FIRMS data; without the cron trigger `/api/hotspots` stays `unavailable` (`Cache-Control: no-store`).
5. Verify, build, and deploy:
   ```bash
   npm run check:security && npm run check:ui && npm test && npm run build
   npx wrangler deploy
   ```

### 4. Rebuilding Historical Replay Data (Optional)

```bash
FIRMS_MAP_KEY=your_key_here npm run bake:replay
```

---

## Repository Structure

```text
wildfire-watch/
├── .github/workflows/ci.yml    # GitHub Actions: security, UI hygiene, Worker tests, build
├── astro.config.mjs            # Astro 5 static build config
├── wrangler.toml.example       # Sanitized Cloudflare Worker + D1 + observability template
├── worker/
│   ├── index.js                # Standalone edge router, read-only API, tile failover proxy & CSP
│   ├── sentinel-ingest.js      # D1 ingest lease, health states & public run summaries
│   └── schema.sql              # D1 detections + meta schema
├── tests/
│   └── worker.test.mjs         # Node test runner suite (read-only GET, Suomi filter, lease, headers)
├── src/
│   ├── lib/
│   │   ├── sentinel-live.js    # Data-first live feed, health states & detail dialog
│   │   ├── sentinel-map.js     # Lazy MapLibre loader with tile failover & no-WebGL fallback
│   │   └── sentinel-status.css # Status & fallback panel styles
│   ├── pages/
│   │   ├── index.astro         # Broadsheet shell, command palette, SEO JSON-LD & layout
│   │   └── 404.astro           # Obsidian broadsheet 404 page
│   ├── styles/
│   │   └── editorial.css       # Obsidian / Warm Newsprint design tokens & responsive layout
│   └── scripts/
│       ├── fire.js             # MapLibre GL v5 controller, dual-theme layers, chart & replay
│       ├── theme.js            # Dual-theme state & localStorage persistence
│       ├── export-fire.js      # Pure ESM CSV & GeoJSON exporters
│       ├── indonesia.js        # Archipelago presets, 38 provinces, TZ & peat corridors
│       └── thermal-sites.js    # Border filter & 2-tier industrial/volcano classifier
├── scripts/
│   ├── bake-replay.mjs         # Archival FIRMS SP dataset builder
│   ├── check-ui-hygiene.mjs    # Automated font, inline-style, FIRMS link, emoji & term guard
│   └── security-check.mjs      # Pre-push secret/ID/email/path scanner
├── public/
│   ├── data/                   # Offline basemap GeoJSON + replay-kalteng-2019.json
│   ├── fonts/                  # Self-hosted Newsreader, Schibsted Grotesk, IBM Plex Mono WOFF2
│   ├── og-fire.png             # OpenGraph / Twitter card (1200×630)
│   └── robots.txt & sitemap.xml
├── docs/                       # Desktop Obsidian, Warm Newsprint & mobile previews
├── CITATION.cff                # Machine-readable citation metadata (v2.0.0)
├── SECURITY.md                 # Threat boundaries & vulnerability disclosure
├── THIRD_PARTY_NOTICES.md      # Font, basemap & dataset attributions
└── LICENSE                     # MIT License
```

---

## Ringkasan Bahasa Indonesia

**Wildfire Watch (`Sentinel Api`) v2.0** adalah pemantau titik panas (*hotspot*) kebakaran hutan dan lahan (*karhutla*) Indonesia berbasis **NASA FIRMS VIIRS 375 m** yang dapat diakses di **[fire.transbulent.id](https://fire.transbulent.id/)**.

Pembaruan utama v2.0:
- **Desain Broadsheet Dua Tema**: Pilihan **Obsidian** (gelap) dan **Warm Newsprint** (terang) dengan sinkronisasi peta dasar Esri Canvas + proxy cadangan `/api/tiles/*`, serta tipografi lokal `Newsreader`, `Schibsted Grotesk`, dan `IBM Plex Mono`.
- **Palet Perintah (`Ctrl+K` / `/`), Grafik SVG & Ekspor**: Lompat cepat antar wilayah, ganti tema/mode, aktifkan filter tampilan peta (`#filter-bbox`), pantau histogram aktivitas harian/jam dalam SVG native, serta unduh deteksi aktif ke **CSV** atau **GeoJSON**.
- **Disiplin Ilmiah & Keamanan Edge**: Titik panas bukan konfirmasi kebakaran; Suomi NPP hanya muncul pada arsip **Replay Kalteng 2019** (43.786 deteksi); FRP tidak pernah dijumlahkan melintasi waktu; tautan verifikasi **NASA FIRMS** tetap terlihat di mode mobile saat panel dilipat; serta Worker diperkuat terhadap probe scanner dengan header CSP/COOP/CORP ketat dan observability aktif.

---

## Citation & License

Use GitHub's **"Cite this repository"** widget ([CITATION.cff](CITATION.cff)) to cite this software. Satellite data courtesy of NASA FIRMS EOSDIS ([Schroeder et al., 2014](https://doi.org/10.1016/j.rse.2013.12.008)). Code is licensed under the [MIT License](LICENSE); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party notices.
