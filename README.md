# Wildfire Watch · Sentinel Api v2.5

**Indonesia wildfire & peatland hotspot monitor powered by NASA FIRMS VIIRS 375 m — featuring brightness temperature (`T_I4`, `T_I5`, `ΔT`) & saturation flags, actual VIIRS `scan × track` pixel footprints, deduplicated cluster cell/envelope area estimates, Open-Meteo surface weather & indicative downwind cones, D1 daily rollups & live records, interactive AOI polygon drawing, a second `01 Analisis` broadsheet page, optional budget-capped Workers AI summaries, and a hardened Cloudflare Worker.**

[![CI](https://github.com/gisrad/wildfire-watch/actions/workflows/ci.yml/badge.svg)](https://github.com/gisrad/wildfire-watch/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live_Map-fire.transbulent.id-ffb000?style=flat-square&logo=cloudflare&logoColor=12130e)](https://fire.transbulent.id/)
[![NASA FIRMS](https://img.shields.io/badge/Data-NASA_FIRMS_VIIRS_375m-ff5a1f?style=flat-square)](https://firms.modaps.eosdis.nasa.gov/)
[![Stack](https://img.shields.io/badge/Stack-Astro_5_+_MapLibre_GL_v5-1e293b?style=flat-square)](https://maplibre.org/)
[![Edge](https://img.shields.io/badge/Edge-Cloudflare_Workers_+_D1-f38020?style=flat-square&logo=cloudflareworkers&logoColor=white)](https://workers.cloudflare.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=flat-square)](LICENSE)

![Sentinel Api v2.5 Obsidian desktop view over Indonesia](docs/preview-desktop.png)

<details>
<summary>Warm Newsprint Replay, 01 Analisis page &amp; mobile previews</summary>

![Sentinel Api v2.5 Warm Newsprint desktop view with Kalteng 2019 replay](docs/preview-newsprint.png)

![Sentinel Api v2.5 01 Analisis broadsheet page](docs/preview-analisis.png)

<p align="center">
  <img src="docs/preview-mobile.png" alt="Sentinel Api v2.5 mobile layout over Indonesia" width="340" />
</p>

</details>

---

## Scientific Guardrails (P0)

- **Hotspot ≠ confirmed fire**: satellite thermal anomalies are not ground-confirmed fires, and one fire can be detected across multiple passes/satellites.
- **Brightness temperature ≠ flame temperature**: `T_I4` (3.74 µm) and `T_I5` (11.45 µm) are in Kelvin; channel I-4 saturates around **367 K** (explicitly flagged).
- **Footprint & cluster area ≠ official burned area**: VIIRS `scan × track` footprints, unique 375 m cells (`~14.06 ha/cell`), and convex-hull envelopes are indicative detection footprints, never official KLHK burned area.
- **Downwind cone ≠ smoke dispersion model**: the surface wind cone (`(wind_from_deg + 180) % 360` from Open-Meteo) indicates approximate surface wind direction, not a HYSPLIT/atmospheric dispersion model.
- **FRP is never summed across time**: shown per detection or max per cluster.
- **Suomi NPP is archive-only**: live mode ingests strictly `VIIRS_NOAA20_NRT` and `VIIRS_NOAA21_NRT`.

---

## What's New in v2.5

| Feature | Summary |
|---|---|
| **Thermal Signature (`A`)** | Worker parses `bright_ti4` & `bright_ti5` from FIRMS CSV; popups & exports show `T_I4`, `T_I5`, `ΔT`, I-4 saturation (`≥366.5 K`), and indicative thermal phase (`flaming` / `smoldering` / `active` / `mild`). Adds `FRP min.` and `Siang/Malam` filters. |
| **Pixel Footprints & Cluster Area (`B`)** | Parses `scan × track` km; toggleable `Tapak 375m` polygon layer (`z ≥ 9.5`), unique 375 m cell count/area (`~ha`), and convex-hull cluster envelope on the map. |
| **D1 Rollup, Records & 7-Day Time-Lapse (`C`)** | Non-destructive `daily_stats` (365-day retention) & `records` tables rolled up by cron *before* 7-day raw pruning, plus an interactive sliding 24 h time-lapse scrubber across the live 7-day dataset. |
| **Surface Weather & Wind Cone (`D`)** | Read-only `/api/weather?lat=&lon=` proxy to Open-Meteo (snapped to `0.1°`, cached 45 min) displaying °C, RH%, 24 h rain, wind speed, and an indicative downwind polygon + centerline axis on the active cluster. |
| **`01 Analisis` Page & Custom AOI (`E`)** | New `/analisis/` broadsheet page with 6 KPI record cards (separate from the Kalteng 2019 benchmark), 14/30/90-day SVG trend chart with 7-day moving average, WIB diurnal histogram, and 38-province ranking table. Interactive **Gambar AOI** polygon tool filters live stats & CSV/GeoJSON exports. |
| **Optional Workers AI Briefs (`F`)** | Cron-driven 24 h & 7 d summaries via optional `[ai]` binding with strict `$3.50/mo` budget circuit breaker and automatic deterministic fallback (also used on `/api/brief`). |

---

## Quickstart & Replay Archive Baking

```bash
git clone https://github.com/gisrad/wildfire-watch.git
cd wildfire-watch
npm ci
npm run dev
```

Open `http://127.0.0.1:4324/` and switch to **Replay · Kalteng 2019** (`43,786` authentic archival detections) without any API keys.

To bake the optional second real FIRMS archive (**Sumsel 2023 · OKI–Palembang**) using your own FIRMS key:

```bash
FIRMS_MAP_KEY=your_key_here npm run bake:replay -- --scenario sumsel-2023
```

### Verification Gates

```bash
npm run check:security
npm run check:ui
npm test
npm run build
```

### Deploy on Cloudflare Workers + D1

1. Copy `wrangler.toml.example` → `wrangler.toml` (keep `wrangler.toml` untracked).
2. Create D1 and apply `worker/schema.sql`:
   ```bash
   npx wrangler d1 create wildfire-watch
   npx wrangler d1 execute wildfire-watch --remote --file=worker/schema.sql
   ```
3. Set your NASA FIRMS key secret:
   ```bash
   npx wrangler secret put FIRMS_MAP_KEY
   ```
4. Optionally uncomment `[ai]` in `wrangler.toml` for scheduled Workers AI briefs (falls back cleanly to deterministic summaries when omitted).
5. Run gates and deploy:
   ```bash
   npm run check:security && npm run check:ui && npm test && npm run build
   npx wrangler deploy
   ```

---

## Repository Structure

```text
wildfire-watch/
├── .github/workflows/ci.yml    # Security, UI hygiene, Worker & metrics tests, Astro build
├── wrangler.toml.example       # Sanitized Worker + D1 + optional [ai] + observability template
├── worker/
│   ├── index.js                # Standalone Worker: FIRMS ingest, D1 rollup, /api/hotspots|analytics|weather|brief|tiles
│   ├── sentinel-ingest.js      # D1 ingest lease & public run health summaries
│   └── schema.sql              # detections (+ ti4/ti5/scan/track), daily_stats, records, meta
├── tests/
│   └── worker.test.mjs         # Node test runner suite (read-only GET, lease, metrics, weather, rollup)
├── src/
│   ├── pages/
│   │   ├── index.astro         # 00 Peta broadsheet UI, AOI tool, cluster/weather card & Ctrl+K palette
│   │   ├── analisis.astro      # 01 Analisis: records, AI briefs, daily trend, diurnal WIB & provinces
│   │   └── 404.astro           # Obsidian broadsheet 404 page
│   ├── styles/editorial.css    # Dual-theme broadsheet tokens (Obsidian / Warm Newsprint)
│   ├── lib/                    # sentinel-live.js, sentinel-map.js, sentinel-status.css
│   └── scripts/
│       ├── fire.js             # MapLibre v5 controller, footprints, wind cone, AOI & 7d time-lapse
│       ├── analisis.js         # Broadsheet analytics charts, province table & independent brief loader
│       ├── fire-metrics.js     # Pure ESM thermal phase, footprint, convex hull, wind cone, AOI & diurnal
│       ├── export-fire.js      # CSV & GeoJSON exporters (includes thermal & pixel columns)
│       ├── theme.js            # Dual-theme state & persistence
│       ├── indonesia.js        # Archipelago presets, 38 provinces, TZ & peat corridors
│       └── thermal-sites.js    # Border filter & 2-tier stationary thermal classifier
├── scripts/
│   ├── bake-replay.mjs         # Archival FIRMS SP builder (--scenario kalteng-2019|sumsel-2023)
│   ├── check-ui-hygiene.mjs    # Fonts, inline styles, FIRMS link, emoji & forbidden-term guard
│   └── security-check.mjs      # Pre-push secret/ID/email/path scanner
├── public/                     # Replay JSON, offline GeoJSON, self-hosted WOFF2 fonts, sitemap.xml
├── docs/                       # Obsidian, Newsprint Replay, 01 Analisis & mobile previews
├── CITATION.cff                # Software citation metadata (v2.5.0)
├── THIRD_PARTY_NOTICES.md      # Fonts, Open-Meteo, Esri, AWS Terrain & NASA FIRMS notices
└── LICENSE                     # MIT License
```

---

## Ringkasan Bahasa Indonesia

**Wildfire Watch (`Sentinel Api`) v2.5** menambahkan metrik sains dan analitik lengkap di atas desain broadsheet dua tema (**Obsidian** / **Warm Newsprint**):
- **Suhu Kecerahan (`T_I4`, `T_I5`, `ΔT`) & Tapak Piksel 375 m**: penanda kejenuhan sensor `I-4` (~367 K), fase termal indikatif, filter `FRP min.`/`Siang-Malam`, layer poligon `scan × track`, serta estimasi luas sel unik & amplop klaster.
- **Rekor, Rollup D1 & Time-Lapse 7 Hari**: agregasi harian permanen (`daily_stats`), papan rekor live (`records`) terpisah dari benchmark Kalteng 2019, dan pemutar jendela geser 24 jam pada data live 7 hari.
- **Cuaca Permukaan & Arah Angin Hilir Indikatif**: proxy **Open-Meteo** (`/api/weather`) untuk suhu °C, kelembapan %, hujan 24 jam, kecepatan angin, dan kerucut arah angin hilir pada klaster aktif.
- **Halaman `01 Analisis` & Gambar AOI**: tren 14/30/90 hari, profil diurnal WIB, peringkat provinsi, ringkasan situasi AI opsional berbatas biaya (`$3.50/bulan`), dan alat poligon area kustom untuk statistik & ekspor CSV/GeoJSON.

## Citation & License

Use GitHub's **"Cite this repository"** widget ([CITATION.cff](CITATION.cff)). Data courtesy of NASA FIRMS EOSDIS ([Schroeder et al., 2014](https://doi.org/10.1016/j.rse.2013.12.008)) and [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Code is released under the [MIT License](LICENSE).
