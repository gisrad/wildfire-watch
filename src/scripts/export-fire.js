// Pure ESM exporters for NASA FIRMS VIIRS hotspot features (Node & browser compatible).

export const FIRE_CSV_HEADER =
  'acq_time_utc,lat,lon,frp_mw,confidence,satellite,daynight,category_est,subtype,site_est,peat_est,province';

function toUtcIso(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n)) return '';
  const ms = n > 1e11 ? n : n * 1000;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function normalizeRow(feature) {
  const coords = feature?.geometry?.coordinates || [];
  const p = feature?.properties || {};
  const lon = Number(coords[0]);
  const lat = Number(coords[1]);
  const frp = Number(p.frp);
  return {
    acq_time_utc: toUtcIso(p.ts),
    lat: Number.isFinite(lat) ? Number(lat.toFixed(5)) : '',
    lon: Number.isFinite(lon) ? Number(lon.toFixed(5)) : '',
    frp_mw: Number.isFinite(frp) ? Number(frp.toFixed(1)) : '',
    confidence: p.conf || '',
    satellite: p.sat || '',
    daynight: p.dn || '',
    category_est: p.kind || '',
    subtype: p.subType || '',
    site_est: p.siteName || '',
    peat_est: p.peat ? 'true' : 'false',
    province: p.province || ''
  };
}

export function toFireCsv(features = []) {
  const rows = [FIRE_CSV_HEADER];
  for (const f of features) {
    const r = normalizeRow(f);
    rows.push(
      [
        r.acq_time_utc,
        r.lat,
        r.lon,
        r.frp_mw,
        r.confidence,
        r.satellite,
        r.daynight,
        r.category_est,
        r.subtype,
        r.site_est,
        r.peat_est,
        r.province
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return rows.join('\n') + '\n';
}

export function toFireGeoJson(features = []) {
  const out = [];
  for (const f of features) {
    const r = normalizeRow(f);
    if (r.lon === '' || r.lat === '') continue;
    out.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [r.lon, r.lat]
      },
      properties: {
        acq_time_utc: r.acq_time_utc,
        frp_mw: r.frp_mw === '' ? null : r.frp_mw,
        confidence: r.confidence || null,
        satellite: r.satellite || null,
        daynight: r.daynight || null,
        category_est: r.category_est || null,
        subtype: r.subtype || null,
        site_est: r.site_est || null,
        peat_est: r.peat_est === 'true',
        province: r.province || null
      }
    });
  }
  return {
    type: 'FeatureCollection',
    features: out
  };
}

export function downloadBlob(filename, content, mimeType = 'text/plain;charset=utf-8') {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
    return false;
  }
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}
