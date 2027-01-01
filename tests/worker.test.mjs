import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import fire from '../worker/index.js';
import { withIngestLease } from '../worker/sentinel-ingest.js';
import {
  buildPixelFootprintPolygon,
  buildWindConeGeoJson,
  classifyThermalSignature,
  computeClusterAreaMetrics,
  computeDiurnalBins,
  pointInPolygon,
  summarizeAoi
} from '../src/scripts/fire-metrics.js';
import { FIRE_CSV_HEADER, toFireCsv } from '../src/scripts/export-fire.js';

const now = () => Math.floor(Date.now() / 1000);
const fireSources = { VIIRS_NOAA20_NRT: 8, VIIRS_NOAA21_NRT: 7, VIIRS_SNPP_NRT: 9 };
const deferred = () => Promise.withResolvers();

async function createDb(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(await readFile(new URL('../worker/schema.sql', import.meta.url), 'utf8'));
  let writes = 0;
  function prepare(query, params = []) {
    return {
      bind: (...args) => prepare(query, args),
      first: async () => sql.prepare(query).get(...params),
      all: async () => ({ results: sql.prepare(query).all(...params) }),
      run: async () => {
        writes += 1;
        return { meta: { changes: sql.prepare(query).run(...params).changes } };
      }
    };
  }
  return {
    sql,
    DB: { prepare, batch: (list) => Promise.all(list.map((stmt) => stmt.run())) },
    writes: () => writes,
    meta(key, value) {
      sql.prepare('INSERT OR REPLACE INTO meta (key,value) VALUES (?,?)').run(key, JSON.stringify(value));
    }
  };
}

function installCache(t) {
  const original = globalThis.caches;
  globalThis.caches = { default: { match: async () => undefined, put: async () => {}, delete: async () => true } };
  t.after(() => { globalThis.caches = original; });
}

async function scheduled(env) {
  const jobs = [];
  await fire.scheduled({}, env, { waitUntil(job) { jobs.push(job); } });
  await Promise.all(jobs);
}

test('public GET/HEAD never writes D1 or hits upstream on cold or stale catalogues', async (t) => {
  installCache(t);
  const original = globalThis.fetch;
  let upstream = 0;
  globalThis.fetch = async () => { upstream += 1; throw new Error('Unexpected upstream'); };
  t.after(() => { globalThis.fetch = original; });

  const db = await createDb(t);
  const cold = await fire.fetch(new Request('https://fire.test/api/hotspots?refresh=1'), { DB: db.DB }, { waitUntil() {} });
  assert.equal(cold.status, 200);
  assert.equal(cold.headers.get('cache-control'), 'no-store');
  assert.equal((await cold.json()).health.state, 'unavailable');

  db.meta('last_ingest', { at: now() - 4000, sources: fireSources });
  const stale = await fire.fetch(new Request('https://fire.test/api/hotspots?refresh=1'), { DB: db.DB }, { waitUntil() {} });
  assert.equal((await stale.json()).health.state, 'stale');

  const post = await fire.fetch(new Request('https://fire.test/api/hotspots', { method: 'POST' }), { DB: db.DB }, { waitUntil() {} });
  assert.equal(post.status, 405);

  assert.equal(db.writes(), 0);
  assert.equal(upstream, 0);
});

test('removes retired Suomi NPP live points and masks private legacy diagnostics', async (t) => {
  installCache(t);
  const db = await createDb(t);
  const at = now();
  const sources = { ...fireSources, VIIRS_NOAA21_NRT: 'gagal: private upstream diagnostic' };
  db.meta('last_ingest', { at, total: 17, ok_sources: 3, sources });
  db.meta('last_attempt', { at, ok: true, total: 17, ok_sources: 3, sources });
  const add = db.sql.prepare('INSERT INTO detections (id,lat,lon,frp,conf,sat,daynight,acq_ts) VALUES (?,?,?,?,?,?,?,?)');
  add.run('legacy', -2.3, 114.3, 100, 'n', 'N', 'N', at - 10);
  add.run('live', -2.3, 114.3, 18, 'n', 'N20', 'N', at - 9);

  const body = await (await fire.fetch(new Request('https://fire.test/api/hotspots?hours=48'), { DB: db.DB }, { waitUntil() {} })).json();
  assert.equal(body.health.state, 'partial');
  assert.deepEqual(body.health.sources, { VIIRS_NOAA20_NRT: 'ok', VIIRS_NOAA21_NRT: 'unavailable' });
  assert.deepEqual(body.points.map((p) => p[4]), ['N20']);
  assert.doesNotMatch(JSON.stringify(body), /private upstream|SNPP/);
});

test('withIngestLease excludes overlap and prevents stale owner deleting successor', async (t) => {
  const db = await createDb(t);
  const first = deferred();
  const firstRan = deferred();
  const older = withIngestLease(db.DB, async () => { firstRan.resolve(); await first.promise; });
  await firstRan.promise;

  let overlaps = 0;
  await withIngestLease(db.DB, () => { overlaps += 1; });
  assert.equal(overlaps, 0);

  db.sql.prepare('UPDATE meta SET value=? WHERE key=?').run(`${now() - 1}:expired`, 'scheduled_ingest_lease');
  const later = deferred();
  const laterRan = deferred();
  const newer = withIngestLease(db.DB, async () => { laterRan.resolve(); await later.promise; });
  await laterRan.promise;

  const owner = db.sql.prepare('SELECT value FROM meta WHERE key=?').get('scheduled_ingest_lease').value;
  first.resolve();
  await older;
  assert.equal(db.sql.prepare('SELECT value FROM meta WHERE key=?').get('scheduled_ingest_lease').value, owner);

  later.resolve();
  await newer;
  assert.equal(db.sql.prepare('SELECT value FROM meta WHERE key=?').get('scheduled_ingest_lease'), undefined);
});

test('security headers, strict font-src, scanner probe 404, and atomic Cache-Control', async (t) => {
  const db = await createDb(t);
  const assets = {
    async fetch(req) {
      const p = new URL(req.url).pathname;
      const ct = p.endsWith('.woff2') ? 'font/woff2' : p.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8';
      return new Response('ok', { status: 200, headers: { 'content-type': ct } });
    }
  };

  const probe = await fire.fetch(new Request('https://fire.test/.env'), { DB: db.DB, ASSETS: assets }, { waitUntil() {} });
  assert.equal(probe.status, 404);
  assert.equal(probe.headers.get('cache-control'), 'no-store');

  const html = await fire.fetch(new Request('https://fire.test/'), { DB: db.DB, ASSETS: assets }, { waitUntil() {} });
  assert.equal(html.status, 200);
  assert.equal(html.headers.get('x-frame-options'), 'DENY');
  assert.equal(html.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(html.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(html.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
  assert.match(html.headers.get('content-security-policy') || '', /font-src 'self'(?:;|$)/);

  const font = await fire.fetch(new Request('https://fire.test/fonts/Newsreader-wght.woff2'), { DB: db.DB, ASSETS: assets }, { waitUntil() {} });
  assert.equal(font.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  const data = await fire.fetch(new Request('https://fire.test/data/replay-kalteng-2019.json'), { DB: db.DB, ASSETS: assets }, { waitUntil() {} });
  assert.equal(data.headers.get('cache-control'), 'public, max-age=86400');
});

test('fire-metrics.js and CSV export cover thermal phase, footprint, cluster area, wind cone, AOI, and diurnal bins', () => {
  const sat = classifyThermalSignature(367.0, 298.5, 42.0, 'D', false);
  assert.equal(sat.saturated, true);
  assert.equal(sat.code, 'flaming');
  assert.equal(sat.deltaT, 68.5);

  const smolder = classifyThermalSignature(320.0, 295.0, 6.0, 'N', true);
  assert.equal(smolder.code, 'smoldering');

  const fp = buildPixelFootprintPolygon(114.0, -2.5, 0.5, 0.4);
  assert.equal(fp.areaHa, 20.0);

  const feats = [
    { type: 'Feature', geometry: { type: 'Point', coordinates: [114.0, -2.5] }, properties: { frp: 15, ts: 1700000000, kind: 'karhutla', peat: true, ti4: 345, ti5: 300, dn: 'N', scan: 0.4, track: 0.4 } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [114.0005, -2.5005] }, properties: { frp: 28, ts: 1700003600, kind: 'karhutla', peat: true, ti4: 367, ti5: 299, dn: 'N', scan: 0.5, track: 0.4 } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [114.02, -2.51] }, properties: { frp: 12, ts: 1700007200, kind: 'karhutla', peat: true, ti4: 330, ti5: 298, dn: 'D', scan: 0.4, track: 0.4 } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [114.01, -2.495] }, properties: { frp: 9, ts: 1700010800, kind: 'industri', peat: false, ti4: 325, ti5: 297, dn: 'N', scan: 0.4, track: 0.4 } }
  ];

  const cm = computeClusterAreaMetrics(feats.slice(0, 3));
  assert.equal(cm.uniqueCells, 2);
  assert.equal(cm.uniqueCellAreaHa, 28.1);
  assert.ok(cm.envelopeAreaHa >= cm.uniqueCellAreaHa);

  const wind = buildWindConeGeoJson(114.0, -2.5, 90, 15);
  assert.equal(wind.features[0].properties.downwind_deg, 270);

  const square = [[113.99, -2.52], [114.03, -2.52], [114.03, -2.49], [113.99, -2.49], [113.99, -2.52]];
  assert.equal(pointInPolygon(114.0, -2.5, square), true);
  assert.equal(summarizeAoi(feats, square).total, 4);
  assert.equal(computeDiurnalBins(feats).length, 24);

  assert.match(FIRE_CSV_HEADER, /bright_ti4_k,bright_ti5_k,delta_t_k,scan_km,track_km,pixel_area_ha,thermal_phase_est/);
  assert.match(toFireCsv(feats.slice(0, 1)), /,345,300,45,0\.4,0\.4,16,active/);
});

test('v2.5 ingests ti4/ti5/scan/track, rolls up daily_stats/records, proxies /api/weather, serves /api/analytics and /api/brief', async (t) => {
  installCache(t);
  const db = await createDb(t);
  const original = globalThis.fetch;
  const todayIso = new Date().toISOString().slice(0, 10);
  globalThis.fetch = async (url) => {
    if (String(url).includes('open-meteo.com')) {
      return Response.json({
        current: { temperature_2m: 31.4, relative_humidity_2m: 62, wind_speed_10m: 14.2, wind_direction_10m: 135, precipitation: 0.0 },
        hourly: { precipitation: Array(24).fill(0.2) }
      });
    }
    const header = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,bright_ti5,frp,daynight';
    if (String(url).includes('VIIRS_NOAA20_NRT')) {
      return new Response([
        header,
        `-2.51,114.01,367.2,0.42,0.39,${todayIso},0630,N20,h,301.0,48.5,D`,
        `-2.52,114.02,331.0,0.40,0.38,${todayIso},1915,N20,n,296.5,11.2,N`
      ].join('\n'));
    }
    return new Response(`${header}\n`);
  };
  t.after(() => { globalThis.fetch = original; });

  await scheduled({ DB: db.DB, FIRMS_MAP_KEY: 'local-fixture' });

  const writesBefore = db.writes();
  const hBody = await (await fire.fetch(new Request('https://fire.test/api/hotspots?hours=48'), { DB: db.DB }, { waitUntil() {} })).json();
  assert.equal(hBody.points.length, 2);
  assert.equal(hBody.points[0].length, 11);
  assert.equal(hBody.points[0][7], 367.2);

  const anBody = await (await fire.fetch(new Request('https://fire.test/api/analytics?days=90'), { DB: db.DB }, { waitUntil() {} })).json();
  assert.equal(anBody.using_live_fallback, false);
  assert.equal(anBody.records.max_frp_karhutla.value_num, 48.5);
  assert.equal(anBody.records.max_ti4_karhutla.value_num, 367.2);

  const brBody = await (await fire.fetch(new Request('https://fire.test/api/brief'), { DB: db.DB }, { waitUntil() {} })).json();
  assert.equal(brBody.engine, 'deterministic');

  const badWx = await fire.fetch(new Request('https://fire.test/api/weather?lat=50&lon=10'), { DB: db.DB }, { waitUntil() {} });
  assert.equal(badWx.status, 400);
  const wxBody = await (await fire.fetch(new Request('https://fire.test/api/weather?lat=-2.51&lon=114.01'), { DB: db.DB }, { waitUntil() {} })).json();
  assert.equal(wxBody.downwind_deg, 315);
  assert.equal(wxBody.rain_24h_mm, 4.8);

  assert.equal(db.writes(), writesBefore);
});
