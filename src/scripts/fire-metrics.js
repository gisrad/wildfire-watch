// Pure ESM scientific metrics, geometry, AOI, and diurnal helpers for Sentinel Api (apps/fire).
// Zero DOM dependencies — compatible with Node tests, Cloudflare Workers, and browsers.

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const CELL_LAT_DEG = 0.0034; // ~375 m VIIRS I-band nominal resolution
const CELL_AREA_HA = 14.06;  // 0.375 km x 0.375 km = 14.0625 ha (rounded to 14.06)

function finiteNum(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function classifyThermalSignature(ti4, ti5, frp, dn, peat) {
  const t4 = finiteNum(ti4);
  const t5 = finiteNum(ti5);
  const frpNum = finiteNum(frp) ?? 0;
  const deltaT = t4 !== null && t5 !== null ? Number((t4 - t5).toFixed(1)) : null;
  const saturated = t4 !== null && t4 >= 366.5;

  if (t4 === null) {
    return { code: 'unknown', label: 'Tanpa data T_I4', saturated: false, deltaT: null };
  }
  if (saturated || (deltaT !== null && deltaT >= 38 && frpNum >= 25)) {
    return {
      code: 'flaming',
      label: saturated ? 'Nyala kuat · jenuh I-4' : 'Nyala kuat (indikatif)',
      saturated,
      deltaT
    };
  }
  if (dn === 'N' && peat && deltaT !== null && deltaT < 32) {
    return { code: 'smoldering', label: 'Bara/persisten malam (indikatif)', saturated: false, deltaT };
  }
  if (deltaT !== null && deltaT >= 18) {
    return { code: 'active', label: 'Anomali aktif (indikatif)', saturated: false, deltaT };
  }
  return { code: 'mild', label: 'Anomali termal rendah (indikatif)', saturated: false, deltaT };
}

export function buildPixelFootprintPolygon(lon, lat, scanKm, trackKm) {
  const cx = finiteNum(lon);
  const cy = finiteNum(lat);
  if (cx === null || cy === null) return null;
  const sRaw = finiteNum(scanKm);
  const tRaw = finiteNum(trackKm);
  const s = Math.max(0.25, Math.min(2.5, sRaw !== null && sRaw > 0 ? sRaw : 0.375));
  const t = Math.max(0.25, Math.min(2.5, tRaw !== null && tRaw > 0 ? tRaw : 0.375));
  const cosLat = Math.max(0.2, Math.cos(cy * DEG_TO_RAD));
  const halfLat = (t / 2) / 111.0;
  const halfLon = (s / 2) / (111.0 * cosLat);
  const minLon = Number((cx - halfLon).toFixed(6));
  const maxLon = Number((cx + halfLon).toFixed(6));
  const minLat = Number((cy - halfLat).toFixed(6));
  const maxLat = Number((cy + halfLat).toFixed(6));
  const ring = [
    [minLon, minLat],
    [maxLon, minLat],
    [maxLon, maxLat],
    [minLon, maxLat],
    [minLon, minLat]
  ];
  return { ring, areaHa: Number((s * t * 100).toFixed(1)) };
}

function cross(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function monotoneChainHull(points) {
  if (points.length <= 2) return points.slice();
  const sorted = points
    .slice()
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const dedup = [];
  for (const pt of sorted) {
    const prev = dedup[dedup.length - 1];
    if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) dedup.push(pt);
  }
  if (dedup.length < 3) return dedup;

  const lower = [];
  for (const p of dedup) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = dedup.length - 1; i >= 0; i -= 1) {
    const p = dedup[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export function polygonAreaKm2(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return 0;
  let refLat = 0;
  const openLen = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.length - 1
    : ring.length;
  if (openLen < 3) return 0;
  for (let i = 0; i < openLen; i += 1) refLat += ring[i][1];
  refLat /= openLen;
  const cosLat = Math.max(0.2, Math.cos(refLat * DEG_TO_RAD));

  let area2 = 0;
  for (let i = 0; i < openLen; i += 1) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % openLen];
    const x1 = p1[0] * 111.0 * cosLat;
    const y1 = p1[1] * 111.0;
    const x2 = p2[0] * 111.0 * cosLat;
    const y2 = p2[1] * 111.0;
    area2 += x1 * y2 - x2 * y1;
  }
  return Number((Math.abs(area2) / 2).toFixed(4));
}

export function computeClusterAreaMetrics(features = []) {
  const cellSet = new Set();
  const coords = [];
  let pixelAreaSum = 0;
  let pixelAreaCount = 0;
  let ti4Max = null;
  let deltaTMax = null;
  let dayCount = 0;
  let nightCount = 0;
  let sumLon = 0;
  let sumLat = 0;

  for (const f of features) {
    const c = f?.geometry?.coordinates;
    if (!Array.isArray(c) || c.length < 2) continue;
    const lon = finiteNum(c[0]);
    const lat = finiteNum(c[1]);
    if (lon === null || lat === null) continue;
    coords.push([lon, lat]);
    sumLon += lon;
    sumLat += lat;

    const cosLat = Math.max(0.2, Math.cos(lat * DEG_TO_RAD));
    const cellLonDeg = CELL_LAT_DEG / cosLat;
    const cx = Math.floor(lon / cellLonDeg);
    const cy = Math.floor(lat / CELL_LAT_DEG);
    cellSet.add(`${cx},${cy}`);

    const p = f.properties || {};
    const scan = finiteNum(p.scan);
    const track = finiteNum(p.track);
    if (scan !== null && scan > 0 && track !== null && track > 0) {
      const s = Math.max(0.25, Math.min(2.5, scan));
      const t = Math.max(0.25, Math.min(2.5, track));
      pixelAreaSum += s * t * 100;
      pixelAreaCount += 1;
    }

    const ti4 = finiteNum(p.ti4);
    const ti5 = finiteNum(p.ti5);
    if (ti4 !== null && (ti4Max === null || ti4 > ti4Max)) ti4Max = Number(ti4.toFixed(1));
    if (ti4 !== null && ti5 !== null) {
      const dt = Number((ti4 - ti5).toFixed(1));
      if (deltaTMax === null || dt > deltaTMax) deltaTMax = dt;
    }
    if (p.dn === 'N') nightCount += 1;
    else if (p.dn === 'D') dayCount += 1;
  }

  const uniqueCells = cellSet.size;
  const uniqueCellAreaHa = Number((uniqueCells * CELL_AREA_HA).toFixed(1));
  const avgPixelAreaHa = pixelAreaCount > 0 ? Number((pixelAreaSum / pixelAreaCount).toFixed(1)) : null;

  let hullRing = null;
  let envelopeAreaHa = uniqueCellAreaHa;

  if (coords.length > 0) {
    const hull = monotoneChainHull(coords);
    if (hull.length >= 3) {
      hullRing = [...hull.map((pt) => [Number(pt[0].toFixed(5)), Number(pt[1].toFixed(5))]), [Number(hull[0][0].toFixed(5)), Number(hull[0][1].toFixed(5))]];
      const km2 = polygonAreaKm2(hullRing);
      envelopeAreaHa = Number(Math.max(uniqueCellAreaHa, km2 * 100).toFixed(1));
    } else {
      const cLon = sumLon / coords.length;
      const cLat = sumLat / coords.length;
      const d = 0.004;
      hullRing = [
        [Number((cLon - d).toFixed(5)), Number(cLat.toFixed(5))],
        [Number(cLon.toFixed(5)), Number((cLat - d).toFixed(5))],
        [Number((cLon + d).toFixed(5)), Number(cLat.toFixed(5))],
        [Number(cLon.toFixed(5)), Number((cLat + d).toFixed(5))],
        [Number((cLon - d).toFixed(5)), Number(cLat.toFixed(5))]
      ];
      envelopeAreaHa = uniqueCellAreaHa;
    }
  }

  return {
    uniqueCells,
    uniqueCellAreaHa,
    envelopeAreaHa,
    avgPixelAreaHa,
    hullRing,
    ti4Max,
    deltaTMax,
    dayCount,
    nightCount
  };
}

function destPoint(lon, lat, bearingDeg, distKm) {
  const brng = bearingDeg * DEG_TO_RAD;
  const ang = distKm / EARTH_RADIUS_KM;
  const lat1 = lat * DEG_TO_RAD;
  const lon1 = lon * DEG_TO_RAD;
  const sinLat2 = Math.sin(lat1) * Math.cos(ang) + Math.cos(lat1) * Math.sin(ang) * Math.cos(brng);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const lon2 = lon1 + Math.atan2(
    Math.sin(brng) * Math.sin(ang) * Math.cos(lat1),
    Math.cos(ang) - Math.sin(lat1) * Math.sin(lat2)
  );
  return [Number((lon2 * RAD_TO_DEG).toFixed(5)), Number((lat2 * RAD_TO_DEG).toFixed(5))];
}

export function buildWindConeGeoJson(lon, lat, windFromDeg, speedKmh) {
  const originLon = finiteNum(lon);
  const originLat = finiteNum(lat);
  if (originLon === null || originLat === null) {
    return { type: 'FeatureCollection', features: [] };
  }
  const fromDeg = finiteNum(windFromDeg) ?? 0;
  const speed = finiteNum(speedKmh) ?? 8;
  const downwindDeg = ((fromDeg % 360) + 360 + 180) % 360;
  const reachKm = Math.max(8, Math.min(35, Math.round(speed * 1.4)));
  const halfSpread = speed < 8 ? 26 : speed < 20 ? 20 : 16;

  const origin = [Number(originLon.toFixed(5)), Number(originLat.toFixed(5))];
  const steps = 12;
  const arc = [];
  for (let i = 0; i <= steps; i += 1) {
    const b = downwindDeg - halfSpread + (i / steps) * (halfSpread * 2);
    arc.push(destPoint(originLon, originLat, b, reachKm));
  }
  const tip = destPoint(originLon, originLat, downwindDeg, reachKm);

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [[origin, ...arc, origin]] },
        properties: { kind: 'cone', downwind_deg: Math.round(downwindDeg), reach_km: reachKm, half_spread_deg: halfSpread }
      },
      {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [origin, tip] },
        properties: { kind: 'axis', downwind_deg: Math.round(downwindDeg), reach_km: reachKm }
      }
    ]
  };
}

export function pointInPolygon(lon, lat, ring) {
  const x = finiteNum(lon);
  const y = finiteNum(lat);
  if (x === null || y === null || !Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function summarizeAoi(features = [], ring = []) {
  const closed =
    Array.isArray(ring) && ring.length >= 3
      ? ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
        ? ring
        : [...ring, ring[0]]
      : [];
  const inside = closed.length >= 4
    ? features.filter((f) => pointInPolygon(f?.geometry?.coordinates?.[0], f?.geometry?.coordinates?.[1], closed))
    : [];

  let karhutla = 0;
  let industri = 0;
  let vulkanik = 0;
  let peat = 0;
  let frpMax = 0;
  let ti4Max = null;
  let deltaTMax = null;
  let dayCount = 0;
  let nightCount = 0;
  const cellSet = new Set();

  for (const f of inside) {
    const [lon, lat] = f.geometry.coordinates;
    const p = f.properties || {};
    if (p.kind === 'industri') industri += 1;
    else if (p.kind === 'vulkanik') vulkanik += 1;
    else karhutla += 1;
    if (p.peat) peat += 1;
    const frp = finiteNum(p.frp) ?? 0;
    if (frp > frpMax) frpMax = frp;
    const ti4 = finiteNum(p.ti4);
    const ti5 = finiteNum(p.ti5);
    if (ti4 !== null && (ti4Max === null || ti4 > ti4Max)) ti4Max = Number(ti4.toFixed(1));
    if (ti4 !== null && ti5 !== null) {
      const dt = Number((ti4 - ti5).toFixed(1));
      if (deltaTMax === null || dt > deltaTMax) deltaTMax = dt;
    }
    if (p.dn === 'N') nightCount += 1;
    else if (p.dn === 'D') dayCount += 1;

    const cosLat = Math.max(0.2, Math.cos(lat * DEG_TO_RAD));
    cellSet.add(`${Math.floor(lon / (CELL_LAT_DEG / cosLat))},${Math.floor(lat / CELL_LAT_DEG)}`);
  }

  return {
    total: inside.length,
    karhutla,
    industri,
    vulkanik,
    peat,
    uniqueCells: cellSet.size,
    uniqueCellAreaHa: Number((cellSet.size * CELL_AREA_HA).toFixed(1)),
    frpMax: Number(frpMax.toFixed(1)),
    ti4Max,
    deltaTMax,
    dayCount,
    nightCount,
    aoiAreaKm2: Number(polygonAreaKm2(closed).toFixed(2))
  };
}

export function computeDiurnalBins(features = []) {
  const bins = Array.from({ length: 24 }, (_, hour) => ({ hour, karhutla: 0, nonKarhutla: 0 }));
  for (const f of features) {
    const p = f?.properties || {};
    const ts = finiteNum(p.ts);
    if (ts === null) continue;
    const wibHour = ((Math.floor(ts / 3600) + 7) % 24 + 24) % 24;
    if (p.kind === 'karhutla') bins[wibHour].karhutla += 1;
    else bins[wibHour].nonKarhutla += 1;
  }
  return bins;
}

export function compassLabelId(deg) {
  if (!Number.isFinite(Number(deg))) return '–';
  const dirs = ['Utara', 'Timur Laut', 'Timur', 'Tenggara', 'Selatan', 'Barat Daya', 'Barat', 'Barat Laut'];
  const idx = Math.round((((Number(deg) % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}
