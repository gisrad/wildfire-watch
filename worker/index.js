// Worker publik fire.transbulent.id: aset statis, API hotspot, analitik rollup, cuaca permukaan indikatif,
// ringkasan Workers AI terjadwal (dengan pagar biaya $3.50/bulan), dan ingest FIRMS terjadwal ke D1.
// MAP_KEY FIRMS hanya ada di secret FIRMS_MAP_KEY dan tidak pernah dikirim ke browser.
import { describeIngest, publicRun, recordIngestFailure, sourceFailure, withIngestLease } from './sentinel-ingest.js';
import { locateIndonesia, isPeatCorridor } from '../src/scripts/indonesia.js';
import { buildPersistMap, classifyThermalPoint } from '../src/scripts/thermal-sites.js';

const FIRMS_BASE = 'https://firms.modaps.eosdis.nasa.gov/api/area/csv';
// Batas timur 141,02° = garis batas RI–PNG; lebih dari itu memasukkan titik PNG.
const INDONESIA_BBOX = '94,-11.5,141.02,6.5';
const SOURCES = ['VIIRS_NOAA20_NRT', 'VIIRS_NOAA21_NRT'];
// Rentang 1 hari FIRMS sering belum memuat lintasan terbaru; ambil 2 hari lalu buang duplikat lewat PRIMARY KEY.
const INGEST_DAYS = 2;
const RETAIN_SECONDS = 7 * 24 * 3600;
const DAILY_RETAIN_DAYS = 365;
const STALE_SECONDS = 60 * 60;
const VALID_HOURS = [24, 48, 72, 168];
const PERSIST_CELL = 0.02;
const CELL_LAT_DEG = 0.0034; // ~375 m
const DEG_TO_RAD = Math.PI / 180;
const CACHE_VER = 4;
const ROWS_PER_INSERT = 8; // 12 kolom x 8 baris = 96 parameter, di bawah batas D1 (100)

const BENCHMARK_REPLAY = {
  id: 'kalteng-2019',
  title: 'Kalimantan Tengah 2019',
  detections: 43786,
  days: 20,
  period: '1–20 Sep 2019',
  note: 'Arsip benchmark VIIRS SNPP + NOAA-20 (terpisah dari rekor live)'
};

const AI_MODELS = ['@cf/aisingapore/gemma-sea-lion-v4-27b-it', '@cf/meta/llama-3.3-70b-instruct-fp8-fast'];
const AI_MONTHLY_CAP_USD = 3.50;
const AI_FREE_NEURONS_MONTHLY_BUFFER = 250000;
const AI_USD_PER_1K_NEURONS = 0.011;
const AI_MODEL_RATES = {
  '@cf/aisingapore/gemma-sea-lion-v4-27b-it': { inPer1M: 31876, outPer1M: 50488 },
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': { inPer1M: 26636, outPer1M: 204818 }
};
const AI_BRIEF_MIN_INTERVAL_SEC = 3600;
const AI_BRIEF_MAX_AGE_SEC = 6 * 3600;
const AI_DIGEST_MIN_INTERVAL_SEC = 21600;

const BRIEF_24H_SYSTEM_PROMPT =
  'Kamu adalah asisten komunikasi pemantauan titik panas satelit Indonesia yang tenang, faktual, dan netral. ' +
  'Ringkas aktivitas titik panas VIIRS 24 jam dalam 2–3 kalimat bahasa Indonesia biasa (tanpa markdown, tanpa bullet) hanya berdasarkan fakta yang diberikan. ' +
  'Jangan pernah menyebut "total FRP", jangan mengklaim titik panas sebagai kebakaran terkonfirmasi atau luas terbakar resmi, jangan menginstruksikan evakuasi, dan ingatkan bahwa verifikasi resmi mengacu pada NASA FIRMS / otoritas terkait.';

const DIGEST_7D_SYSTEM_PROMPT =
  'Kamu adalah asisten pemantauan titik panas satelit Indonesia yang tenang, faktual, dan netral. ' +
  'Susun ringkasan pola titik panas VIIRS 7 hari dalam 2–3 kalimat bahasa Indonesia biasa (tanpa markdown, tanpa bullet) hanya berdasarkan statistik yang diberikan. ' +
  'Bedakan dugaan sumber tetap/kawah dari deteksi lahan dan zona gambut perkiraan, jangan pernah menyebut "total FRP" atau luas terbakar resmi, dan jangan memprediksi kebakaran.';

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tiles.openfreemap.org https://s3.amazonaws.com https://server.arcgisonline.com https://*.basemaps.cartocdn.com https://tile.openstreetmap.org",
  "connect-src 'self' https://tiles.openfreemap.org https://s3.amazonaws.com https://server.arcgisonline.com https://*.basemaps.cartocdn.com https://tile.openstreetmap.org https://cloudflareinsights.com",
  "font-src 'self'",
  "worker-src 'self' blob:",
  "child-src blob:",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ');

const SCANNER_DOTENV_RE = /(?:^|\/)\.env(?:$|[._-])|\.env(?:\.[a-z0-9_-]+)?$/i;
const SCANNER_EXT_RE =
  /\.(?:php[0-9]?|phtml|phar|asp|aspx|jsp|jspx|cgi|pl|py|sh|sql|sqlite3?|dump|zip|rar|7z|tar|gz|tgz|bz2|xz|bak|old|orig|save|swp|swo|log|ya?ml|ini|conf|config)$/i;
const SCANNER_PREFIX_RE =
  /^\/(?:wp-(?:admin|content|includes|json|login|config|cron|signup|trackback)(?:\/|$|\.)|wordpress(?:\/|$)|xmlrpc\.php$|phpmyadmin(?:\/|$)|pma(?:\/|$)|adminer(?:\/|$|\.)|cgi-bin(?:\/|$)|vendor\/|___proxy_subdomain|livewire\/|telescope(?:\/|$)|_profiler(?:\/|$)|actuator(?:\/|$)|server-status$|admin\/login(?:\/|$)|\.(?:git|svn|hg|aws|ssh|docker|vscode|DS_Store)(?:\/|$))/i;

export function isScannerProbePath(pathname) {
  if (typeof pathname !== 'string' || pathname.length === 0) return false;
  if (pathname.includes('\0') || pathname.includes('\\')) return true;
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return true;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return true;
  return (
    SCANNER_DOTENV_RE.test(decoded) ||
    SCANNER_EXT_RE.test(decoded) ||
    SCANNER_PREFIX_RE.test(decoded)
  );
}

const TILE_ROUTE_RX = /^\/api\/tiles\/(dark|dark_ref|light|light_ref|esri)\/(\d{1,2})\/(\d+)\/(\d+)\.(png|jpg)$/;
const TILE_HEADERS = {
  'User-Agent': 'Sentinel-Transbulent/1.0 (+https://fire.transbulent.id)',
  Accept: 'image/png,image/jpeg,image/*,*/*'
};

function finiteNum(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function isForeignTerritory(lat, lon) {
  if (lon >= 98.2 && lon <= 104.7 && lat >= 1.22) {
    const malaccaLimitLon = 98.0 + ((5.8 - Math.min(lat, 5.8)) / 4.55) * 5.5;
    if (lon > malaccaLimitLon || (lat >= 1.22 && lon >= 103.5)) return true;
  }
  if (lat > 4.35 && lon >= 114.5 && lon <= 119.5) return true;
  if (lat >= 4.0 && lat <= 5.1 && lon >= 114.0 && lon <= 115.4) return true;
  if (lat > 1.25 && lon >= 109.5 && lon < 114.5) {
    const sarawakMinLat = 0.92 + (lon - 109.5) * 0.65;
    if (lat > sarawakMinLat) return true;
  }
  if (lat <= -8.18 && lat >= -9.55 && lon >= 125.05 && lon <= 127.38) {
    if (!(lat > -8.26 && lon > 125.72)) return true;
  }
  if (lat >= -9.50 && lat <= -9.15 && lon >= 124.10 && lon <= 124.50) return true;
  return false;
}

function securityHeaders(headers) {
  headers.set('Content-Security-Policy', CSP);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('Strict-Transport-Security', 'max-age=31536000');
  return headers;
}

function json(body, status = 200, cacheSeconds = 0) {
  const headers = securityHeaders(new Headers({ 'content-type': 'application/json; charset=utf-8' }));
  headers.set('Cache-Control', cacheSeconds ? `public, max-age=${cacheSeconds}` : 'no-store');
  headers.set('X-Robots-Tag', 'noindex');
  return new Response(JSON.stringify(body), { status, headers });
}

function snapHours(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 48;
  for (const bucket of VALID_HOURS) {
    if (n <= bucket) return bucket;
  }
  return VALID_HOURS[VALID_HOURS.length - 1];
}

function hotspotCacheRequest(hours) {
  return new Request(`https://cache.wildfire-watch.internal/api/hotspots?v=${CACHE_VER}&hours=${hours}`, { method: 'GET' });
}

function briefCacheRequest() {
  return new Request(`https://cache.wildfire-watch.internal/api/brief?v=${CACHE_VER}`, { method: 'GET' });
}

function analyticsCacheRequest(days) {
  return new Request(`https://cache.wildfire-watch.internal/api/analytics?v=${CACHE_VER}&days=${days}`, { method: 'GET' });
}

function weatherCacheRequest(lat, lon) {
  return new Request(`https://cache.wildfire-watch.internal/api/weather?v=${CACHE_VER}&lat=${lat}&lon=${lon}`, { method: 'GET' });
}

function dayIsoUtc(unixSec) {
  return new Date(unixSec * 1000).toISOString().slice(0, 10);
}

function cellKey375(lon, lat) {
  const cosLat = Math.max(0.2, Math.cos(lat * DEG_TO_RAD));
  return `${Math.floor(lon / (CELL_LAT_DEG / cosLat))},${Math.floor(lat / CELL_LAT_DEG)}`;
}

// acq_date "YYYY-MM-DD" + acq_time "HHMM" (UTC, kadang tanpa nol depan) -> detik Unix
function acqTimestamp(date, time) {
  const t = String(time).padStart(4, '0');
  const ms = Date.parse(`${date}T${t.slice(0, 2)}:${t.slice(2, 4)}:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export function parseFirmsCsv(text, source) {
  const lines = text.trim().split('\n');
  const header = lines[0].split(',').map((h) => h.trim());
  const col = (name) => header.indexOf(name);
  const iLat = col('latitude'), iLon = col('longitude'), iFrp = col('frp'), iConf = col('confidence');
  const iDate = col('acq_date'), iTime = col('acq_time'), iSat = col('satellite'), iDn = col('daynight');
  const iTi4 = col('bright_ti4'), iTi5 = col('bright_ti5'), iScan = col('scan'), iTrack = col('track');
  if (iLat < 0 || iLon < 0 || iDate < 0 || iTime < 0) {
    throw new Error('Invalid FIRMS CSV header');
  }
  const rows = [];
  for (let n = 1; n < lines.length; n++) {
    const f = lines[n].split(',');
    const lat = Number(f[iLat]), lon = Number(f[iLon]);
    const ts = acqTimestamp(f[iDate], f[iTime]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || ts === null) continue;
    if (isForeignTerritory(lat, lon)) continue;
    const sat = (iSat >= 0 && f[iSat]) ? f[iSat].trim() : source;
    const ti4 = iTi4 >= 0 ? finiteNum(f[iTi4]) : null;
    const ti5 = iTi5 >= 0 ? finiteNum(f[iTi5]) : null;
    const scan = iScan >= 0 ? finiteNum(f[iScan]) : null;
    const track = iTrack >= 0 ? finiteNum(f[iTrack]) : null;
    rows.push({
      id: `${sat}|${ts}|${lat.toFixed(5)}|${lon.toFixed(5)}`,
      lat, lon,
      frp: Number(f[iFrp]) || 0,
      conf: iConf >= 0 ? (f[iConf]?.trim() || null) : null,
      sat,
      daynight: iDn >= 0 ? (f[iDn]?.trim() || null) : null,
      acq_ts: ts,
      ti4: ti4 !== null ? Number(ti4.toFixed(1)) : null,
      ti5: ti5 !== null ? Number(ti5.toFixed(1)) : null,
      scan: scan !== null && scan > 0 ? Number(scan.toFixed(2)) : null,
      track: track !== null && track > 0 ? Number(track.toFixed(2)) : null
    });
  }
  return rows;
}

async function readMetaJson(env, key) {
  const row = await env.DB.prepare('SELECT value FROM meta WHERE key=?').bind(key).first();
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

async function upsertMeta(db, key, value) {
  await db
    .prepare('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .bind(key, JSON.stringify(value))
    .run();
}

function monthKey(nowSec) {
  return new Date(nowSec * 1000).toISOString().slice(0, 7);
}

function estimateTokens(value) {
  const chars = typeof value === 'number' ? value : String(value || '').length;
  return Math.ceil(chars / 3.2);
}

function estimateNeurons(model, inTokens, outTokens) {
  const rate = AI_MODEL_RATES[model] || AI_MODEL_RATES[AI_MODELS[1]];
  return (inTokens / 1e6) * rate.inPer1M + (outTokens / 1e6) * rate.outPer1M;
}

function computeEstUsd(estNeurons) {
  const paidNeurons = Math.max(0, (Number(estNeurons) || 0) - AI_FREE_NEURONS_MONTHLY_BUFFER);
  return Number(((paidNeurons / 1000) * AI_USD_PER_1K_NEURONS).toFixed(6));
}

function normalizeBudget(raw, nowSec) {
  const month = monthKey(nowSec);
  if (!raw || typeof raw !== 'object' || raw.month !== month) {
    return {
      month,
      calls: 0,
      brief_calls: 0,
      digest_calls: 0,
      est_neurons: 0,
      est_usd: 0,
      cap_usd: AI_MONTHLY_CAP_USD,
      updated_at: nowSec
    };
  }
  const estNeurons = Number.isFinite(raw.est_neurons) ? raw.est_neurons : 0;
  const estUsd = Number.isFinite(raw.est_usd) ? raw.est_usd : computeEstUsd(estNeurons);
  return {
    month,
    calls: Number(raw.calls) || 0,
    brief_calls: Number(raw.brief_calls) || 0,
    digest_calls: Number(raw.digest_calls) || 0,
    est_neurons: Number(estNeurons.toFixed(2)),
    est_usd: Number(estUsd.toFixed(6)),
    cap_usd: AI_MONTHLY_CAP_USD,
    updated_at: Number(raw.updated_at) || nowSec
  };
}

function addBudgetUsage(budget, kind, aiResult, nowSec) {
  const estNeurons = Number((budget.est_neurons + (aiResult.neurons || 0)).toFixed(2));
  return {
    ...budget,
    calls: budget.calls + 1,
    brief_calls: budget.brief_calls + (kind === 'brief' ? 1 : 0),
    digest_calls: budget.digest_calls + (kind === 'digest' ? 1 : 0),
    est_neurons: estNeurons,
    est_usd: computeEstUsd(estNeurons),
    cap_usd: AI_MONTHLY_CAP_USD,
    updated_at: nowSec
  };
}

function publicBudget(budget) {
  const estUsd = Number((budget?.est_usd || 0).toFixed(6));
  return {
    month: budget.month,
    calls: budget.calls || 0,
    est_neurons: Number((budget.est_neurons || 0).toFixed(2)),
    est_usd: estUsd,
    cap_usd: AI_MONTHLY_CAP_USD,
    pct_of_5usd: Number(((estUsd / 5.0) * 100).toFixed(2)),
    guarded: estUsd >= AI_MONTHLY_CAP_USD
  };
}

function extractAiText(res) {
  if (typeof res === 'string') return res;
  if (typeof res?.response === 'string') return res.response;
  const content = res?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : '';
}

function sanitizeFireAiText(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw
    .replace(/[*_`>#]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length < 35 || text.length > 750) return null;
  if (/\b(segera evakuasi|total frp|luas terbakar resmi|peringatan evakuasi)\b/i.test(text)) return null;
  return text;
}

async function runWorkersAi(env, systemPrompt, userPrompt, maxTokens = 220) {
  if (!env?.AI || typeof env.AI.run !== 'function') return null;
  const inTokens = estimateTokens(systemPrompt) + estimateTokens(userPrompt);
  for (const model of AI_MODELS) {
    try {
      const res = await env.AI.run(model, {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        max_tokens: maxTokens,
        temperature: 0.2
      });
      const text = sanitizeFireAiText(extractAiText(res));
      if (text) {
        const outTokens = estimateTokens(text);
        const neurons = estimateNeurons(model, inTokens, outTokens);
        return { text, model, inTokens, outTokens, neurons };
      }
    } catch {
      // Coba model cadangan atau fallback deterministik
    }
  }
  return null;
}

async function purgeHotspotCache() {
  const cache = caches.default;
  await Promise.allSettled([
    ...VALID_HOURS.map((h) => cache.delete(hotspotCacheRequest(h))),
    cache.delete(briefCacheRequest()),
    ...[14, 30, 90, 365].map((d) => cache.delete(analyticsCacheRequest(d)))
  ]);
}

async function queryPersistentCells(env) {
  const res = await env.DB.prepare(
    `SELECT
       CAST(ROUND(lon / ?) AS INTEGER) AS cx,
       CAST(ROUND(lat / ?) AS INTEGER) AS cy,
       COUNT(*) AS n,
       COUNT(DISTINCT CAST(acq_ts / 86400 AS INTEGER)) AS days,
       COUNT(DISTINCT CAST(acq_ts / 1800 AS INTEGER)) AS passes,
       SUM(CASE WHEN daynight = 'N' THEN 1 ELSE 0 END) AS night_n,
       MAX(lat) - MIN(lat) AS dlat,
       MAX(lon) - MIN(lon) AS dlon
     FROM detections
     WHERE sat NOT IN ('N', 'VIIRS_SNPP_NRT')
     GROUP BY cx, cy
     HAVING days >= 2 AND passes >= 4`
  )
    .bind(PERSIST_CELL, PERSIST_CELL)
    .all();

  const out = [];
  for (const r of res.results || []) {
    const spanKm = Math.hypot(r.dlat || 0, r.dlon || 0) * 111.0;
    const nightPct = r.n > 0 ? Math.round((100 * (r.night_n || 0)) / r.n) : 0;
    if (spanKm <= 2.0 && nightPct >= 55) {
      out.push([r.cx, r.cy, r.days, r.passes, nightPct, Number(spanKm.toFixed(2))]);
    }
  }
  return out;
}

function aggregateDetections(rows, persistCells, nowSec) {
  const persistMap = buildPersistMap(persistCells || []);
  const dailyMap = new Map();
  const prov7dMap = new Map();
  const dayKarhutla = new Map();
  const dayPeat = new Map();
  const dayProvKarhutla = new Map();
  const diurnal = Array.from({ length: 24 }, (_, hour) => ({ hour, karhutla: 0, nonKarhutla: 0 }));

  let maxFrp = null;
  let maxTi4 = null;

  for (const r of rows || []) {
    if (isForeignTerritory(r.lat, r.lon)) continue;
    if (r.conf === 'l') continue;
    const peat = isPeatCorridor(r.lat, r.lon);
    const cls = classifyThermalPoint(r.lat, r.lon, persistMap, peat);
    const loc = locateIndonesia(r.lat, r.lon);
    const day = dayIsoUtc(r.acq_ts);
    const kind = cls.kind || 'karhutla';
    const isPeatWildfire = kind === 'karhutla' && peat;
    const frp = finiteNum(r.frp) ?? 0;
    const ti4 = finiteNum(r.ti4);
    const ck = cellKey375(r.lon, r.lat);

    const dKey = `${day}|${loc.province}|${kind}`;
    let dBucket = dailyMap.get(dKey);
    if (!dBucket) {
      dBucket = {
        day,
        province: loc.province,
        kind,
        detections: 0,
        cells: new Set(),
        peat_n: 0,
        night_n: 0,
        frp_max: 0,
        ti4_max: null
      };
      dailyMap.set(dKey, dBucket);
    }
    dBucket.detections += 1;
    dBucket.cells.add(ck);
    if (isPeatWildfire) dBucket.peat_n += 1;
    if (r.daynight === 'N') dBucket.night_n += 1;
    if (frp > dBucket.frp_max) dBucket.frp_max = frp;
    if (ti4 !== null && (dBucket.ti4_max === null || ti4 > dBucket.ti4_max)) dBucket.ti4_max = ti4;

    // 7-day province summary & WIB diurnal profile
    if (r.acq_ts >= nowSec - 7 * 24 * 3600) {
      const wibHour = ((Math.floor(r.acq_ts / 3600) + 7) % 24 + 24) % 24;
      if (kind === 'karhutla') diurnal[wibHour].karhutla += 1;
      else diurnal[wibHour].nonKarhutla += 1;

      let pBucket = prov7dMap.get(loc.province);
      if (!pBucket) {
        pBucket = {
          province: loc.province,
          island: loc.island,
          karhutla: 0,
          peat: 0,
          non_karhutla: 0,
          cells: new Set(),
          frp_max: 0,
          ti4_max: null
        };
        prov7dMap.set(loc.province, pBucket);
      }
      if (kind === 'karhutla') {
        pBucket.karhutla += 1;
        pBucket.cells.add(ck);
        if (isPeatWildfire) pBucket.peat += 1;
      } else {
        pBucket.non_karhutla += 1;
      }
      if (frp > pBucket.frp_max) pBucket.frp_max = frp;
      if (ti4 !== null && (pBucket.ti4_max === null || ti4 > pBucket.ti4_max)) pBucket.ti4_max = ti4;
    }

    if (kind === 'karhutla') {
      dayKarhutla.set(day, (dayKarhutla.get(day) || 0) + 1);
      if (isPeatWildfire) dayPeat.set(day, (dayPeat.get(day) || 0) + 1);
      const dpKey = `${day}|${loc.province}`;
      dayProvKarhutla.set(dpKey, (dayProvKarhutla.get(dpKey) || 0) + 1);

      if (!maxFrp || frp > maxFrp.value_num) {
        maxFrp = {
          key: 'max_frp_karhutla',
          value_num: Number(frp.toFixed(1)),
          label: `${frp.toFixed(1)} MW`,
          province: loc.province,
          lat: r.lat,
          lon: r.lon,
          recorded_at: r.acq_ts,
          meta_json: JSON.stringify({ sat: r.sat, daynight: r.daynight, peat: isPeatWildfire })
        };
      }
      if (ti4 !== null && (!maxTi4 || ti4 > maxTi4.value_num)) {
        maxTi4 = {
          key: 'max_ti4_karhutla',
          value_num: Number(ti4.toFixed(1)),
          label: `${ti4.toFixed(1)} K${ti4 >= 366.5 ? ' (jenuh)' : ''}`,
          province: loc.province,
          lat: r.lat,
          lon: r.lon,
          recorded_at: r.acq_ts,
          meta_json: JSON.stringify({ sat: r.sat, frp: Number(frp.toFixed(1)), peat: isPeatWildfire })
        };
      }
    }
  }

  const dailyRows = [...dailyMap.values()].map((d) => ({
    day: d.day,
    province: d.province,
    kind: d.kind,
    detections: d.detections,
    unique_cells: d.cells.size,
    peat_n: d.peat_n,
    night_n: d.night_n,
    frp_max: Number(d.frp_max.toFixed(1)),
    ti4_max: d.ti4_max !== null ? Number(d.ti4_max.toFixed(1)) : null,
    updated_at: nowSec
  }));

  const candidateRecords = [];
  if (maxFrp) candidateRecords.push(maxFrp);
  if (maxTi4) candidateRecords.push(maxTi4);

  let peakDay = null;
  for (const [day, count] of dayKarhutla) {
    if (!peakDay || count > peakDay.value_num) {
      peakDay = {
        key: 'peak_day_karhutla',
        value_num: count,
        label: `${day} · ${count} deteksi`,
        province: 'Indonesia',
        lat: null,
        lon: null,
        recorded_at: nowSec,
        meta_json: JSON.stringify({ day })
      };
    }
  }
  if (peakDay) candidateRecords.push(peakDay);

  let peakPeat = null;
  for (const [day, count] of dayPeat) {
    if (!peakPeat || count > peakPeat.value_num) {
      peakPeat = {
        key: 'peak_day_peat',
        value_num: count,
        label: `${day} · ${count} deteksi`,
        province: 'Koridor Gambut',
        lat: null,
        lon: null,
        recorded_at: nowSec,
        meta_json: JSON.stringify({ day })
      };
    }
  }
  if (peakPeat) candidateRecords.push(peakPeat);

  let peakProvDay = null;
  for (const [key, count] of dayProvKarhutla) {
    const [day, province] = key.split('|');
    if (!peakProvDay || count > peakProvDay.value_num) {
      peakProvDay = {
        key: 'peak_province_day',
        value_num: count,
        label: `${province} (${day})`,
        province,
        lat: null,
        lon: null,
        recorded_at: nowSec,
        meta_json: JSON.stringify({ day })
      };
    }
  }
  if (peakProvDay) candidateRecords.push(peakProvDay);

  const provinces7d = [...prov7dMap.values()]
    .map((p) => ({
      province: p.province,
      island: p.island,
      karhutla: p.karhutla,
      peat: p.peat,
      non_karhutla: p.non_karhutla,
      unique_cells: p.cells.size,
      unique_area_ha: Number((p.cells.size * 14.06).toFixed(1)),
      frp_max: Number(p.frp_max.toFixed(1)),
      ti4_max: p.ti4_max !== null ? Number(p.ti4_max.toFixed(1)) : null
    }))
    .sort((a, b) => b.karhutla - a.karhutla || b.non_karhutla - a.non_karhutla);

  return { dailyRows, candidateRecords, provinces7d, diurnal };
}

async function rollupDailyAndRecords(env, nowSec) {
  const [detRes, persistCells] = await Promise.all([
    env.DB.prepare(
      "SELECT lat,lon,frp,conf,sat,daynight,acq_ts,ti4,ti5 FROM detections WHERE sat NOT IN ('N', 'VIIRS_SNPP_NRT')"
    ).all(),
    queryPersistentCells(env).catch(() => [])
  ]);

  const { dailyRows, candidateRecords } = aggregateDetections(detRes.results || [], persistCells, nowSec);
  const stmts = [];

  for (const d of dailyRows) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO daily_stats (day,province,kind,detections,unique_cells,peat_n,night_n,frp_max,ti4_max,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(day,province,kind) DO UPDATE SET
           detections = MAX(daily_stats.detections, excluded.detections),
           unique_cells = MAX(daily_stats.unique_cells, excluded.unique_cells),
           peat_n = MAX(daily_stats.peat_n, excluded.peat_n),
           night_n = MAX(daily_stats.night_n, excluded.night_n),
           frp_max = CASE
             WHEN daily_stats.frp_max IS NULL THEN excluded.frp_max
             WHEN excluded.frp_max IS NULL THEN daily_stats.frp_max
             ELSE MAX(daily_stats.frp_max, excluded.frp_max)
           END,
           ti4_max = CASE
             WHEN daily_stats.ti4_max IS NULL THEN excluded.ti4_max
             WHEN excluded.ti4_max IS NULL THEN daily_stats.ti4_max
             ELSE MAX(daily_stats.ti4_max, excluded.ti4_max)
           END,
           updated_at = excluded.updated_at`
      ).bind(d.day, d.province, d.kind, d.detections, d.unique_cells, d.peat_n, d.night_n, d.frp_max, d.ti4_max, d.updated_at)
    );
  }

  const cutoffDay = dayIsoUtc(nowSec - DAILY_RETAIN_DAYS * 24 * 3600);
  stmts.push(env.DB.prepare('DELETE FROM daily_stats WHERE day < ?').bind(cutoffDay));

  if (stmts.length) await env.DB.batch(stmts);

  // Only advance all-time live records when strictly greater than existing value_num
  const existingRows = await env.DB.prepare('SELECT key, value_num FROM records').all();
  const existingMap = new Map((existingRows.results || []).map((r) => [r.key, Number(r.value_num)]));
  const recStmts = [];
  for (const rec of candidateRecords) {
    const prevVal = existingMap.get(rec.key);
    if (prevVal === undefined || rec.value_num > prevVal) {
      recStmts.push(
        env.DB.prepare(
          `INSERT INTO records (key,value_num,label,province,lat,lon,recorded_at,meta_json)
           VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT(key) DO UPDATE SET
             value_num=excluded.value_num,
             label=excluded.label,
             province=excluded.province,
             lat=excluded.lat,
             lon=excluded.lon,
             recorded_at=excluded.recorded_at,
             meta_json=excluded.meta_json`
        ).bind(rec.key, rec.value_num, rec.label, rec.province, rec.lat, rec.lon, rec.recorded_at, rec.meta_json)
      );
    }
  }
  if (recStmts.length) await env.DB.batch(recStmts);
}

function summarizeRowsForBrief(rows, persistCells) {
  const persistMap = buildPersistMap(persistCells || []);
  let karhutla = 0;
  let nonKarhutla = 0;
  let peat = 0;
  let maxFrp = 0;
  let maxTi4 = null;
  let topProv = new Map();

  for (const r of rows || []) {
    if (isForeignTerritory(r.lat, r.lon) || r.conf === 'l') continue;
    const isPeat = isPeatCorridor(r.lat, r.lon);
    const cls = classifyThermalPoint(r.lat, r.lon, persistMap, isPeat);
    const loc = locateIndonesia(r.lat, r.lon);
    if (cls.kind === 'karhutla') {
      karhutla += 1;
      if (isPeat) peat += 1;
      topProv.set(loc.province, (topProv.get(loc.province) || 0) + 1);
    } else {
      nonKarhutla += 1;
    }
    const frp = finiteNum(r.frp) ?? 0;
    if (frp > maxFrp) maxFrp = frp;
    const ti4 = finiteNum(r.ti4);
    if (ti4 !== null && (maxTi4 === null || ti4 > maxTi4)) maxTi4 = ti4;
  }

  const topProvinces = [...topProv.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, n]) => `${name} (${n})`);

  return { karhutla, nonKarhutla, peat, maxFrp: Number(maxFrp.toFixed(1)), maxTi4, topProvinces };
}

function buildDeterministicBrief(stats, windowHours = 24) {
  const label = windowHours >= 168 ? '7 hari' : `${windowHours} jam`;
  if (stats.karhutla === 0 && stats.nonKarhutla === 0) {
    return `Tidak ada deteksi titik panas berkeyakinan nominal ke atas dalam ${label} terakhir pada data tersedia. Ini bukan bukti tidak ada kebakaran; rujuk NASA FIRMS untuk verifikasi resmi.`;
  }
  const provPart = stats.topProvinces.length ? ` Provinsi teratas: ${stats.topProvinces.join(', ')}.` : '';
  const ti4Part = stats.maxTi4 !== null ? ` Suhu kecerahan I-4 puncak ${stats.maxTi4.toFixed(1)} K.` : '';
  const peatPart = stats.peat > 0 ? ` Sekitar ${stats.peat} deteksi berada di koridor gambut perkiraan.` : '';
  return `Dalam ${label} terakhir tercatat ${stats.karhutla} deteksi lahan/hutan dan ${stats.nonKarhutla} dugaan sumber tetap/kawah (FRP maks ${stats.maxFrp} MW).${ti4Part}${peatPart}${provPart} Titik panas bukan konfirmasi kebakaran; rujuk NASA FIRMS.`;
}

async function maybeRefreshFireBrief24h(env, nowSec, budget, persistCells) {
  if (!env?.AI || typeof env.AI.run !== 'function' || budget.est_usd >= AI_MONTHLY_CAP_USD) return budget;
  const [prev, detRes] = await Promise.all([
    readMetaJson(env, 'ai_brief_24h'),
    env.DB.prepare(
      "SELECT lat,lon,frp,conf,sat,daynight,acq_ts,ti4 FROM detections WHERE acq_ts >= ? AND sat NOT IN ('N', 'VIIRS_SNPP_NRT')"
    ).bind(nowSec - 24 * 3600).all()
  ]);

  const stats = summarizeRowsForBrief(detRes.results || [], persistCells);
  if (stats.karhutla + stats.nonKarhutla === 0) return budget;

  const fingerprint = `${stats.karhutla}:${stats.nonKarhutla}:${stats.peat}:${Math.round(stats.maxFrp)}:${stats.topProvinces[0] || ''}`;
  if (prev?.fingerprint === fingerprint && nowSec - (prev.generated_at || 0) < AI_BRIEF_MAX_AGE_SEC - 600) {
    return budget;
  }
  if (prev?.generated_at && nowSec - prev.generated_at < AI_BRIEF_MIN_INTERVAL_SEC) {
    return budget;
  }

  const userPrompt = [
    `Rentang: 24 jam terakhir`,
    `Deteksi lahan/hutan (nominal+): ${stats.karhutla}`,
    `Dugaan sumber tetap/kawah: ${stats.nonKarhutla}`,
    `Koridor gambut perkiraan: ${stats.peat}`,
    `FRP maksimum per deteksi: ${stats.maxFrp} MW`,
    `Suhu kecerahan I-4 puncak: ${stats.maxTi4 !== null ? `${stats.maxTi4.toFixed(1)} K` : 'belum tersedia'}`,
    `Provinsi teratas: ${stats.topProvinces.join(', ') || '-'}`
  ].join('\n');

  const ai = await runWorkersAi(env, BRIEF_24H_SYSTEM_PROMPT, userPrompt, 220);
  if (!ai) return budget;

  await upsertMeta(env.DB, 'ai_brief_24h', {
    text: ai.text,
    engine: 'workers-ai',
    model: ai.model,
    generated_at: nowSec,
    window_hours: 24,
    karhutla: stats.karhutla,
    non_karhutla: stats.nonKarhutla,
    fingerprint
  });
  return addBudgetUsage(budget, 'brief', ai, nowSec);
}

async function maybeRefreshFireDigest7d(env, nowSec, budget, persistCells) {
  if (!env?.AI || typeof env.AI.run !== 'function' || budget.est_usd >= AI_MONTHLY_CAP_USD) return budget;
  const [prev, detRes] = await Promise.all([
    readMetaJson(env, 'ai_digest_7d'),
    env.DB.prepare(
      "SELECT lat,lon,frp,conf,sat,daynight,acq_ts,ti4 FROM detections WHERE acq_ts >= ? AND sat NOT IN ('N', 'VIIRS_SNPP_NRT')"
    ).bind(nowSec - 7 * 24 * 3600).all()
  ]);

  if (prev?.generated_at && nowSec - prev.generated_at < AI_DIGEST_MIN_INTERVAL_SEC) return budget;
  const stats = summarizeRowsForBrief(detRes.results || [], persistCells);
  if (stats.karhutla + stats.nonKarhutla === 0) return budget;

  const fingerprint = `${stats.karhutla}:${stats.nonKarhutla}:${stats.peat}:${Math.round(stats.maxFrp)}`;
  if (prev?.fingerprint === fingerprint) return budget;

  const userPrompt = [
    `Rentang: 7 hari (168 jam) terakhir`,
    `Deteksi lahan/hutan (nominal+): ${stats.karhutla}`,
    `Dugaan sumber tetap/kawah: ${stats.nonKarhutla}`,
    `Koridor gambut perkiraan: ${stats.peat}`,
    `FRP maksimum per deteksi: ${stats.maxFrp} MW`,
    `Suhu kecerahan I-4 puncak: ${stats.maxTi4 !== null ? `${stats.maxTi4.toFixed(1)} K` : 'belum tersedia'}`,
    `Provinsi teratas: ${stats.topProvinces.join(', ') || '-'}`
  ].join('\n');

  const ai = await runWorkersAi(env, DIGEST_7D_SYSTEM_PROMPT, userPrompt, 240);
  if (!ai) return budget;

  await upsertMeta(env.DB, 'ai_digest_7d', {
    text: ai.text,
    engine: 'workers-ai',
    model: ai.model,
    generated_at: nowSec,
    window_hours: 168,
    karhutla: stats.karhutla,
    non_karhutla: stats.nonKarhutla,
    fingerprint
  });
  return addBudgetUsage(budget, 'digest', ai, nowSec);
}

async function ingest(env) {
  if (!env.FIRMS_MAP_KEY) {
    await recordIngestFailure(env.DB, 'config_missing');
    throw new Error('FIRMS ingest: missing configuration');
  }
  const db = env.DB;
  const results = {};
  let total = 0;
  let okSources = 0;

  try {
    for (const source of SOURCES) {
      const url = `${FIRMS_BASE}/${env.FIRMS_MAP_KEY}/${source}/${INDONESIA_BBOX}/${INGEST_DAYS}`;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows = parseFirmsCsv(await res.text(), source);
        const stmts = [];
        for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
          const chunk = rows.slice(i, i + ROWS_PER_INSERT);
          const placeholders = chunk.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?)').join(',');
          const params = chunk.flatMap((r) => [
            r.id, r.lat, r.lon, r.frp, r.conf, r.sat, r.daynight, r.acq_ts, r.ti4, r.ti5, r.scan, r.track
          ]);
          stmts.push(
            db
              .prepare(
                `INSERT INTO detections (id,lat,lon,frp,conf,sat,daynight,acq_ts,ti4,ti5,scan,track)
                 VALUES ${placeholders}
                 ON CONFLICT(id) DO UPDATE SET
                   ti4 = COALESCE(excluded.ti4, detections.ti4),
                   ti5 = COALESCE(excluded.ti5, detections.ti5),
                   scan = COALESCE(excluded.scan, detections.scan),
                   track = COALESCE(excluded.track, detections.track)`
              )
              .bind(...params)
          );
        }
        if (stmts.length) await db.batch(stmts);
        results[source] = rows.length;
        total += rows.length;
        okSources += 1;
      } catch (err) {
        results[source] = sourceFailure(err);
      }
    }

    const now = Math.floor(Date.now() / 1000);
    const attemptPayload = { at: now, ok: okSources > 0, ok_sources: okSources, total, sources: results };

    if (okSources > 0) {
      // Rollup daily stats & all-time records BEFORE pruning >7 day detections
      await rollupDailyAndRecords(env, now).catch(() => {});
    }

    const metaOps = [
      db
        .prepare("INSERT INTO meta (key,value) VALUES ('last_attempt',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .bind(JSON.stringify(attemptPayload))
    ];

    if (okSources > 0) {
      metaOps.push(
        db.prepare('DELETE FROM detections WHERE acq_ts < ?').bind(now - RETAIN_SECONDS),
        db
          .prepare("INSERT INTO meta (key,value) VALUES ('last_ingest',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
          .bind(JSON.stringify({ at: now, total, ok_sources: okSources, sources: results }))
      );
    }

    await db.batch(metaOps);

    if (okSources > 0) {
      const persistCells = await queryPersistentCells(env).catch(() => []);
      let budget = normalizeBudget(await readMetaJson(env, 'ai_budget_v1'), now);
      const beforeCalls = budget.calls;
      budget = await maybeRefreshFireBrief24h(env, now, budget, persistCells).catch(() => budget);
      budget = await maybeRefreshFireDigest7d(env, now, budget, persistCells).catch(() => budget);
      if (budget.calls !== beforeCalls) {
        await upsertMeta(db, 'ai_budget_v1', budget).catch(() => {});
      }
      await purgeHotspotCache();
    }
    return attemptPayload;
  } catch {
    await recordIngestFailure(db, 'ingest_error');
    throw new Error('FIRMS ingest failed');
  }
}

async function resolveBriefPayload(env, nowSec, persistCells) {
  const [stored24h, stored7d, rawBudget] = await Promise.all([
    readMetaJson(env, 'ai_brief_24h'),
    readMetaJson(env, 'ai_digest_7d'),
    readMetaJson(env, 'ai_budget_v1')
  ]);
  const budget = normalizeBudget(rawBudget, nowSec);
  let brief24 = stored24h;
  if (!brief24?.text) {
    const detRes = await env.DB.prepare(
      "SELECT lat,lon,frp,conf,sat,daynight,acq_ts,ti4 FROM detections WHERE acq_ts >= ? AND sat NOT IN ('N', 'VIIRS_SNPP_NRT')"
    ).bind(nowSec - 24 * 3600).all();
    const stats = summarizeRowsForBrief(detRes.results || [], persistCells || []);
    brief24 = {
      text: buildDeterministicBrief(stats, 24),
      engine: 'deterministic',
      model: null,
      generated_at: nowSec,
      window_hours: 24,
      budget_guarded: budget.est_usd >= AI_MONTHLY_CAP_USD
    };
  }
  let digest7 = stored7d;
  if (!digest7?.text) {
    const detRes = await env.DB.prepare(
      "SELECT lat,lon,frp,conf,sat,daynight,acq_ts,ti4 FROM detections WHERE acq_ts >= ? AND sat NOT IN ('N', 'VIIRS_SNPP_NRT')"
    ).bind(nowSec - 7 * 24 * 3600).all();
    const stats = summarizeRowsForBrief(detRes.results || [], persistCells || []);
    digest7 = {
      text: buildDeterministicBrief(stats, 168),
      engine: 'deterministic',
      model: null,
      generated_at: nowSec,
      window_hours: 168,
      budget_guarded: budget.est_usd >= AI_MONTHLY_CAP_USD
    };
  }
  return { ...brief24, digest_7d: digest7 };
}

async function hotspots(_request, url, env, ctx) {
  const hours = snapHours(url.searchParams.get('hours'));
  const cache = caches.default;
  const cacheKey = hotspotCacheRequest(hours);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const now = Math.floor(Date.now() / 1000);
  const since = now - hours * 3600;
  const [last, attempt, detRes, persistentCells, brief24] = await Promise.all([
    readMetaJson(env, 'last_ingest'),
    readMetaJson(env, 'last_attempt'),
    env.DB.prepare(
      "SELECT lat,lon,frp,conf,sat,daynight,acq_ts,ti4,ti5,scan,track FROM detections WHERE acq_ts >= ? AND sat NOT IN ('N', 'VIIRS_SNPP_NRT') ORDER BY acq_ts"
    )
      .bind(since)
      .all(),
    queryPersistentCells(env).catch(() => null),
    readMetaJson(env, 'ai_brief_24h')
  ]);

  const points = [];
  for (const r of detRes.results || []) {
    if (isForeignTerritory(r.lat, r.lon)) continue;
    points.push([
      r.lon, r.lat, r.frp, r.acq_ts, r.sat, r.conf, r.daynight,
      r.ti4 ?? null, r.ti5 ?? null, r.scan ?? null, r.track ?? null
    ]);
  }

  const health = describeIngest(last, attempt, SOURCES, STALE_SECONDS, now);
  if (!persistentCells && health.state === 'ready') health.state = 'partial';

  let brief = brief24;
  if (!brief?.text) {
    const detBrief = summarizeRowsForBrief(detRes.results || [], persistentCells || []);
    brief = {
      text: buildDeterministicBrief(detBrief, hours),
      engine: 'deterministic',
      model: null,
      generated_at: now,
      window_hours: hours
    };
  }

  const resp = json(
    {
      generated_at: now,
      last_ingest: publicRun(last, SOURCES),
      last_attempt: publicRun(attempt, SOURCES),
      health,
      hours,
      persistent_cells: persistentCells ?? [],
      brief,
      // [lon, lat, frp, acq_ts, sat, conf, daynight, ti4, ti5, scan, track]
      points
    },
    200,
    health.state === 'unavailable' ? 0 : 300
  );
  if (health.state !== 'unavailable') ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  return resp;
}

async function briefEndpoint(env, ctx) {
  const cache = caches.default;
  const cacheKey = briefCacheRequest();
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const now = Math.floor(Date.now() / 1000);
  const persistCells = await queryPersistentCells(env).catch(() => []);
  const payload = await resolveBriefPayload(env, now, persistCells);
  const resp = json(payload, 200, 300);
  ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  return resp;
}

function summarizeDailySeries(dailyRows) {
  const byDay = new Map();
  for (const r of dailyRows) {
    let b = byDay.get(r.day);
    if (!b) {
      b = { day: r.day, karhutla: 0, industri: 0, vulkanik: 0, peat: 0, unique_cells: 0, night_n: 0, frp_max: 0, ti4_max: null };
      byDay.set(r.day, b);
    }
    if (r.kind === 'karhutla') {
      b.karhutla += Number(r.detections) || 0;
      b.unique_cells += Number(r.unique_cells) || 0;
      b.peat += Number(r.peat_n) || 0;
    } else if (r.kind === 'industri') {
      b.industri += Number(r.detections) || 0;
    } else if (r.kind === 'vulkanik') {
      b.vulkanik += Number(r.detections) || 0;
    }
    b.night_n += Number(r.night_n) || 0;
    b.frp_max = Math.max(b.frp_max, Number(r.frp_max) || 0);
    if (r.ti4_max !== null && r.ti4_max !== undefined) {
      const t = Number(r.ti4_max);
      if (Number.isFinite(t) && (b.ti4_max === null || t > b.ti4_max)) b.ti4_max = t;
    }
  }
  const series = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
  // Compute 7-day trailing average on karhutla
  return series.map((row, idx) => {
    const start = Math.max(0, idx - 6);
    const slice = series.slice(start, idx + 1);
    const ma7 = slice.reduce((acc, s) => acc + s.karhutla, 0) / slice.length;
    return { ...row, frp_max: Number(row.frp_max.toFixed(1)), ma7: Number(ma7.toFixed(1)) };
  });
}

function computeAnomaly(dailySeries) {
  if (!dailySeries.length) {
    return { today_karhutla: 0, avg_7d: null, avg_30d: null, ratio_7d: null, ratio_30d: null, label: 'Belum cukup data' };
  }
  const latest = dailySeries[dailySeries.length - 1];
  const prev7 = dailySeries.slice(Math.max(0, dailySeries.length - 8), dailySeries.length - 1);
  const prev30 = dailySeries.slice(Math.max(0, dailySeries.length - 31), dailySeries.length - 1);
  const avg7 = prev7.length ? prev7.reduce((s, r) => s + r.karhutla, 0) / prev7.length : null;
  const avg30 = prev30.length ? prev30.reduce((s, r) => s + r.karhutla, 0) / prev30.length : null;
  const ratio7 = avg7 !== null && avg7 > 0 ? Number((latest.karhutla / avg7).toFixed(2)) : null;
  const ratio30 = avg30 !== null && avg30 > 0 ? Number((latest.karhutla / avg30).toFixed(2)) : null;
  let label = 'Normal';
  const ref = ratio30 ?? ratio7;
  if (ref === null) label = 'Basis awal';
  else if (ref >= 2.0) label = 'Jauh di atas rerata';
  else if (ref >= 1.35) label = 'Di atas rerata';
  else if (ref <= 0.65) label = 'Di bawah rerata';
  return {
    day: latest.day,
    today_karhutla: latest.karhutla,
    avg_7d: avg7 !== null ? Number(avg7.toFixed(1)) : null,
    avg_30d: avg30 !== null ? Number(avg30.toFixed(1)) : null,
    ratio_7d: ratio7,
    ratio_30d: ratio30,
    label
  };
}

async function analyticsEndpoint(_request, url, env, ctx) {
  const rawDays = Number(url.searchParams.get('days'));
  const days = Number.isFinite(rawDays) ? Math.max(7, Math.min(365, Math.round(rawDays))) : 90;
  const cacheBucket = days <= 14 ? 14 : days <= 30 ? 30 : days <= 90 ? 90 : 365;
  const cache = caches.default;
  const cacheKey = analyticsCacheRequest(cacheBucket);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const now = Math.floor(Date.now() / 1000);
  const cutoffDay = dayIsoUtc(now - cacheBucket * 24 * 3600);

  const [last, attempt, persistCells, detRes, storedDaily, storedRecords] = await Promise.all([
    readMetaJson(env, 'last_ingest'),
    readMetaJson(env, 'last_attempt'),
    queryPersistentCells(env).catch(() => []),
    env.DB.prepare(
      "SELECT lat,lon,frp,conf,sat,daynight,acq_ts,ti4,ti5 FROM detections WHERE sat NOT IN ('N', 'VIIRS_SNPP_NRT')"
    ).all(),
    env.DB.prepare(
      'SELECT day,province,kind,detections,unique_cells,peat_n,night_n,frp_max,ti4_max FROM daily_stats WHERE day >= ? ORDER BY day'
    ).bind(cutoffDay).all().catch(() => ({ results: [] })),
    env.DB.prepare(
      'SELECT key,value_num,label,province,lat,lon,recorded_at,meta_json FROM records'
    ).all().catch(() => ({ results: [] }))
  ]);

  const fallbackAgg = aggregateDetections(detRes.results || [], persistCells || [], now);
  const dailySource = (storedDaily.results && storedDaily.results.length > 0)
    ? storedDaily.results
    : fallbackAgg.dailyRows;
  const daily = summarizeDailySeries(dailySource);

  const recSource = (storedRecords.results && storedRecords.results.length > 0)
    ? storedRecords.results
    : fallbackAgg.candidateRecords;
  const records = {};
  for (const r of recSource) {
    records[r.key] = {
      value_num: Number(r.value_num),
      label: r.label,
      province: r.province,
      lat: r.lat,
      lon: r.lon,
      recorded_at: r.recorded_at
    };
  }

  const health = describeIngest(last, attempt, SOURCES, STALE_SECONDS, now);
  const resp = json(
    {
      generated_at: now,
      days: cacheBucket,
      health,
      daily,
      records,
      provinces_7d: fallbackAgg.provinces7d,
      diurnal_wib: fallbackAgg.diurnal,
      anomaly: computeAnomaly(daily),
      using_live_fallback: !(storedDaily.results && storedDaily.results.length > 0),
      benchmark_replay: BENCHMARK_REPLAY
    },
    200,
    health.state === 'unavailable' ? 0 : 600
  );
  if (health.state !== 'unavailable') ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  return resp;
}

async function weatherEndpoint(_request, url, _env, ctx) {
  const latRaw = finiteNum(url.searchParams.get('lat'));
  const lonRaw = finiteNum(url.searchParams.get('lon'));
  if (latRaw === null || lonRaw === null || latRaw < -12 || latRaw > 7 || lonRaw < 94 || lonRaw > 142) {
    return json({ error: 'invalid coordinates' }, 400, 0);
  }
  const lat = Number(latRaw.toFixed(1));
  const lon = Number(lonRaw.toFixed(1));

  const cache = caches.default;
  const cacheKey = weatherCacheRequest(lat, lon);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const apiUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,precipitation' +
    '&hourly=precipitation&past_hours=24&forecast_hours=1&timezone=UTC';

  try {
    const res = await fetch(apiUrl, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const cur = data?.current || {};
    const hourlyPrecip = Array.isArray(data?.hourly?.precipitation) ? data.hourly.precipitation : [];
    const last24 = hourlyPrecip.slice(-24);
    const rain24h = Number(last24.reduce((sum, v) => sum + (finiteNum(v) ?? 0), 0).toFixed(1));
    const windFrom = finiteNum(cur.wind_direction_10m);
    const downwindDeg = windFrom !== null ? Math.round(((windFrom % 360) + 360 + 180) % 360) : null;
    const payload = {
      lat,
      lon,
      source: 'Open-Meteo',
      fetched_at: Math.floor(Date.now() / 1000),
      temp_c: finiteNum(cur.temperature_2m),
      rh_pct: finiteNum(cur.relative_humidity_2m),
      wind_kmh: finiteNum(cur.wind_speed_10m),
      wind_from_deg: windFrom !== null ? Math.round(windFrom) : null,
      downwind_deg: downwindDeg,
      precip_now_mm: finiteNum(cur.precipitation),
      rain_24h_mm: rain24h,
      note: 'Kondisi udara & arah angin permukaan indikatif (grid ~0,1°), bukan model dispersi asap.'
    };
    const resp = json(payload, 200, 2700);
    ctx.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  } catch {
    return json({ error: 'weather unavailable' }, 502, 0);
  }
}

const ESRI_TILE_SERVICES = {
  dark: 'Canvas/World_Dark_Gray_Base',
  dark_ref: 'Canvas/World_Dark_Gray_Reference',
  light: 'Canvas/World_Light_Gray_Base',
  light_ref: 'Canvas/World_Light_Gray_Reference',
  esri: 'World_Imagery'
};

function tileUpstreamUrls(style, z, x, y) {
  const service = ESRI_TILE_SERVICES[style];
  return service ? [`https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/${z}/${y}/${x}`] : [];
}

async function proxyTile(request, url, match, ctx) {
  const [, style, zRaw, xRaw, yRaw, ext] = match;
  const z = Number(zRaw);
  const x = Number(xRaw);
  const y = Number(yRaw);
  const limit = 2 ** z;
  if (
    !Number.isInteger(z) || z < 0 || z > 16 ||
    !Number.isSafeInteger(x) || !Number.isSafeInteger(y) ||
    x < 0 || x >= limit || y < 0 || y >= limit
  ) {
    return json({ error: 'not found' }, 404);
  }

  const cache = caches.default;
  const cacheKey = new Request(`${url.origin}${url.pathname}?v=2`, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) {
    if (request.method === 'HEAD') return new Response(null, { status: cached.status, headers: cached.headers });
    return cached;
  }

  let upstreamRes = null;
  let lastStatus = 502;
  for (const target of tileUpstreamUrls(style, z, x, y)) {
    try {
      const res = await fetch(target, { headers: TILE_HEADERS, signal: AbortSignal.timeout(5000) });
      const ct = res.headers.get('content-type') || '';
      if (res.status === 200 && !ct.includes('text/html')) {
        upstreamRes = res;
        break;
      }
      lastStatus = res.status === 404 ? 404 : 502;
      await res.body?.cancel();
    } catch {
      lastStatus = 502;
    }
  }

  if (!upstreamRes) {
    return new Response('Tile unavailable', {
      status: lastStatus === 404 ? 404 : 502,
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*' }
    });
  }

  const headers = new Headers({
    'Content-Type': upstreamRes.headers.get('content-type') || (ext === 'jpg' ? 'image/jpeg' : 'image/png'),
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*'
  });

  if (request.method === 'HEAD') {
    await upstreamRes.body?.cancel();
    return new Response(null, { status: 200, headers });
  }

  const out = new Response(upstreamRes.body, { status: 200, headers });
  ctx.waitUntil(cache.put(cacheKey, out.clone()));
  return out;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 308);
    }
    if (isScannerProbePath(url.pathname)) {
      return new Response('Not Found', {
        status: 404,
        headers: securityHeaders(new Headers({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }))
      });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: securityHeaders(new Headers({ Allow: 'GET, HEAD' })) });
    }
    try {
      if (url.pathname === '/api/hotspots') return await hotspots(request, url, env, ctx);
      if (url.pathname === '/api/brief') return await briefEndpoint(env, ctx);
      if (url.pathname === '/api/analytics') return await analyticsEndpoint(request, url, env, ctx);
      if (url.pathname === '/api/weather') return await weatherEndpoint(request, url, env, ctx);
      if (url.pathname === '/api/status') {
        const now = Math.floor(Date.now() / 1000);
        const [count, dailyDays, last, attempt, rawBudget] = await Promise.all([
          env.DB.prepare('SELECT COUNT(*) AS n FROM detections').first(),
          env.DB.prepare('SELECT COUNT(DISTINCT day) AS d FROM daily_stats').first().catch(() => ({ d: 0 })),
          readMetaJson(env, 'last_ingest'),
          readMetaJson(env, 'last_attempt'),
          readMetaJson(env, 'ai_budget_v1')
        ]);
        return json({
          last_ingest: publicRun(last, SOURCES),
          last_attempt: publicRun(attempt, SOURCES),
          health: describeIngest(last, attempt, SOURCES, STALE_SECONDS, now),
          stored: count?.n ?? 0,
          daily_stats_days: dailyDays?.d ?? 0,
          ai_budget: publicBudget(normalizeBudget(rawBudget, now))
        }, 200, 60);
      }
      const tileMatch = url.pathname.match(TILE_ROUTE_RX);
      if (tileMatch) return await proxyTile(request, url, tileMatch, ctx);
      if (url.pathname.startsWith('/api/')) return json({ error: 'not found' }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: 'server error' }, 500);
    }
    const res = await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    securityHeaders(out.headers);
    const ct = out.headers.get('content-type') || '';
    if (res.status === 200 || res.status === 304) {
      if (url.pathname.startsWith('/_astro/') || url.pathname.startsWith('/fonts/')) {
        out.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (url.pathname.endsWith('.geojson') || url.pathname.startsWith('/data/')) {
        out.headers.set('Cache-Control', 'public, max-age=86400');
      } else if (ct.includes('text/html')) {
        out.headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
      }
    }
    return out;
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(withIngestLease(env.DB, () => ingest(env)));
  }
};
