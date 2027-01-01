import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import fire from '../worker/index.js';
import { withIngestLease } from '../worker/sentinel-ingest.js';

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
  const add = db.sql.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?,?,?)');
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
