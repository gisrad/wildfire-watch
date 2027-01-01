# Third-Party Notices & Data Attributions

The following third-party assets, datasets, and runtime services are bundled or streamed by **Wildfire Watch (`Sentinel Api`)** under their respective licenses and terms:

- **Self-Hosted Typefaces** (`public/fonts/`)
  - **Schibsted Grotesk** (`SchibstedGrotesk-wght.woff2`) — SIL Open Font License, Version 1.1. See [public/fonts/OFL.txt](public/fonts/OFL.txt).
  - **Newsreader** (`Newsreader-wght.woff2`) — SIL Open Font License, Version 1.1.
  - **IBM Plex Mono** (`IBMPlexMono-400.woff2`, `IBMPlexMono-500.woff2`) — SIL Open Font License, Version 1.1.

- **Historical Active Fire Replay Dataset** (`public/data/replay-kalteng-2019.json`)
  Derived from NASA FIRMS EOSDIS VIIRS 375 m standard processing archival detections (`2019-09-01` to `2019-09-20`, Pulang Pisau – Palangka Raya), subject to the NASA Earth Science Data and Information Policy.

- **Offline Basemap GeoJSON** (`public/data/basemap-land.geojson`, `public/data/basemap-provinces.geojson`)
  Simplified land and provincial boundaries bundled locally for WebGL-resilient and offline rendering.

- **Surface Weather API**
  - **Open-Meteo** ([open-meteo.com](https://open-meteo.com/)) — CC BY 4.0 license. Used via the edge Worker proxy (`/api/weather`) rounded to a `0.1°` grid with 45-minute edge caching for indicative surface temperature, humidity, 24h precipitation, and downwind direction.

- **Runtime Geospatial Services**
  - Dual-theme canvas basemap tiles: Esri `World_Dark_Gray_Base` / `World_Dark_Gray_Reference` (Obsidian) and `World_Light_Gray_Base` / `World_Light_Gray_Reference` (Warm Newsprint), with same-origin `/api/tiles/*` failover proxy
  - Terrain elevation RGB tiles: AWS Terrain Tiles (Mapzen / Tilezen)
  - Satellite imagery reference layer: Esri World Imagery
  - Attribution reference: © Esri, HERE, Garmin, © OpenStreetMap contributors
