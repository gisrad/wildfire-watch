// Pure ESM exporters for NASA FIRMS VIIRS hotspot features (Node & browser compatible).
import { classifyThermalSignature } from './fire-metrics.js';

export const FIRE_CSV_HEADER =
  'acq_time_utc,lat,lon,frp_mw,confidence,satellite,daynight,category_est,subtype,site_est,peat_est,province,bright_ti4_k,bright_ti5_k,delta_t_k,scan_km,track_km,pixel_area_ha,thermal_phase_est';

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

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
  const lon = finiteOrNull(coords[0]);
  const lat = finiteOrNull(coords[1]);
  const frp = finiteOrNull(p.frp);
  const ti4 = finiteOrNull(p.ti4);
  const ti5 = finiteOrNull(p.ti5);
  const scan = finiteOrNull(p.scan);
  const track = finiteOrNull(p.track);
  const sig = classifyThermalSignature(ti4, ti5, frp, p.dn, Boolean(p.peat));
  const pixelAreaHa = scan !== null && scan > 0 && track !== null && track > 0
    ? Number((Math.max(0.25, Math.min(2.5, scan)) * Math.max(0.25, Math.min(2.5, track)) * 100).toFixed(1))
    : null;
  return {
    acq_time_utc: toUtcIso(p.ts),
    lat: lat !== null ? Number(lat.toFixed(5)) : '',
    lon: lon !== null ? Number(lon.toFixed(5)) : '',
    frp_mw: frp !== null ? Number(frp.toFixed(1)) : '',
    confidence: p.conf || '',
    satellite: p.sat || '',
    daynight: p.dn || '',
    category_est: p.kind || '',
    subtype: p.subType || '',
    site_est: p.siteName || '',
    peat_est: p.peat ? 'true' : 'false',
    province: p.province || '',
    bright_ti4_k: ti4 !== null ? Number(ti4.toFixed(1)) : '',
    bright_ti5_k: ti5 !== null ? Number(ti5.toFixed(1)) : '',
    delta_t_k: sig.deltaT !== null ? sig.deltaT : '',
    scan_km: scan !== null ? Number(scan.toFixed(2)) : '',
    track_km: track !== null ? Number(track.toFixed(2)) : '',
    pixel_area_ha: pixelAreaHa !== null ? pixelAreaHa : '',
    thermal_phase_est: ti4 !== null ? sig.code : ''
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
        r.province,
        r.bright_ti4_k,
        r.bright_ti5_k,
        r.delta_t_k,
        r.scan_km,
        r.track_km,
        r.pixel_area_ha,
        r.thermal_phase_est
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
        province: r.province || null,
        bright_ti4_k: r.bright_ti4_k === '' ? null : r.bright_ti4_k,
        bright_ti5_k: r.bright_ti5_k === '' ? null : r.bright_ti5_k,
        delta_t_k: r.delta_t_k === '' ? null : r.delta_t_k,
        scan_km: r.scan_km === '' ? null : r.scan_km,
        track_km: r.track_km === '' ? null : r.track_km,
        pixel_area_ha: r.pixel_area_ha === '' ? null : r.pixel_area_ha,
        thermal_phase_est: r.thermal_phase_est || null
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
