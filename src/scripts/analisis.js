import { getTheme, initTheme } from './theme.js';

const $ = (id) => document.getElementById(id);
const fmtNum = new Intl.NumberFormat('id-ID');
const fmtWib = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit'
});

const SVG_NS = 'http://www.w3.org/2000/svg';
const ISLAND_REGION = {
  Sumatera: 'sumatera',
  Kalimantan: 'kalimantan',
  Jawa: 'jawa_nusa',
  'Bali · Nusa': 'jawa_nusa',
  Sulawesi: 'sulawesi',
  'Maluku · Papua': 'maluku_papua'
};

const PALETTES = {
  dark: { grid: '#383632', label: '#b5afa5', fire: '#ff6d1f', ind: '#5cc8ff', ma: '#f4d06f' },
  light: { grid: '#d6cdc5', label: '#55524e', fire: '#c2410c', ind: '#0369a1', ma: '#0b4a3e' }
};

function palette() {
  const t = document.documentElement.dataset.theme === 'light' ? 'light' : getTheme();
  return PALETTES[t] || PALETTES.dark;
}

function makeEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

let state = {
  days: 90,
  analytics: null,
  brief: null
};

initTheme();

function renderRecords(data) {
  const recs = data?.records || {};
  const frp = recs.max_frp_karhutla;
  $('rec-frp').textContent = frp ? `${Number(frp.value_num).toFixed(1)} MW` : '–';
  $('rec-frp-sub').textContent = frp ? `${frp.province || 'Indonesia'}` : 'Belum ada data';

  const ti4 = recs.max_ti4_karhutla;
  $('rec-ti4').textContent = ti4 ? `${Number(ti4.value_num).toFixed(1)} K` : '–';
  $('rec-ti4-sub').textContent = ti4
    ? `${ti4.province || 'Indonesia'}${ti4.value_num >= 366.5 ? ' · jenuh I-4' : ''}`
    : 'Menunggu ingest T_I4';

  const day = recs.peak_day_karhutla;
  $('rec-day').textContent = day ? fmtNum.format(day.value_num) : '–';
  $('rec-day-sub').textContent = day?.label || 'deteksi / hari';

  const peat = recs.peak_day_peat;
  $('rec-peat').textContent = peat ? fmtNum.format(peat.value_num) : '–';
  $('rec-peat-sub').textContent = peat?.label || 'deteksi / hari';

  const prov = recs.peak_province_day;
  $('rec-prov').textContent = prov ? fmtNum.format(prov.value_num) : '–';
  $('rec-prov-sub').textContent = prov?.label || '–';

  const anom = data?.anomaly;
  if (anom && anom.today_karhutla !== undefined) {
    const ratio = anom.ratio_30d ?? anom.ratio_7d;
    $('rec-anom').textContent = ratio !== null ? `${ratio.toFixed(2)}×` : fmtNum.format(anom.today_karhutla);
    const refLabel = anom.avg_30d !== null
      ? `vs rerata 30h (${anom.avg_30d})`
      : anom.avg_7d !== null
        ? `vs rerata 7h (${anom.avg_7d})`
        : anom.label;
    $('rec-anom-sub').textContent = `${anom.label} · ${refLabel}`;
  } else {
    $('rec-anom').textContent = '–';
    $('rec-anom-sub').textContent = '–';
  }

  const bm = data?.benchmark_replay;
  if (bm) {
    $('an-benchmark-copy').textContent =
      `${fmtNum.format(bm.detections)} deteksi · ${bm.days} hari (${bm.period}) · ${bm.note}.`;
  }
}

function renderDailyChart(series) {
  const svg = $('an-daily-chart');
  if (!svg) return;
  const p = palette();
  const W = 880;
  const left = 46;
  const right = W - 18;
  const top = 16;
  const bottom = 188;
  const plotW = right - left;
  const plotH = bottom - top;
  const nodes = [];

  for (const frac of [0.25, 0.5, 0.75, 1]) {
    const y = bottom - frac * plotH;
    nodes.push(makeEl('line', {
      x1: left, y1: y.toFixed(1), x2: right, y2: y.toFixed(1),
      stroke: p.grid, 'stroke-dasharray': '3,3', 'stroke-width': 1
    }));
  }
  nodes.push(makeEl('line', { x1: left, y1: bottom, x2: right, y2: bottom, stroke: p.grid, 'stroke-width': 1 }));

  if (!series || series.length === 0) {
    const bg = makeEl('rect', {
      x: (left + right) / 2 - 140, y: top + plotH / 2 - 13,
      width: 280, height: 26, fill: document.documentElement.dataset.theme === 'light' ? '#ffffff' : '#1e1e1c'
    });
    const t = makeEl('text', {
      x: (left + right) / 2, y: top + plotH / 2 + 4,
      'text-anchor': 'middle', fill: p.label,
      'font-size': 12, 'font-family': 'IBM Plex Mono, ui-monospace, monospace'
    });
    t.textContent = 'Belum ada agregat harian tersimpan.';
    nodes.push(bg, t);
    svg.replaceChildren(...nodes);
    return;
  }

  const visible = series.slice(-state.days);
  let peak = 1;
  for (const r of visible) {
    peak = Math.max(peak, (r.karhutla || 0) + (r.industri || 0) + (r.vulkanik || 0), r.ma7 || 0);
  }

  const step = plotW / visible.length;
  const bw = Math.max(4, Math.min(28, step - 3));
  const maPts = [];

  visible.forEach((r, idx) => {
    const cx = left + idx * step + step / 2;
    const x = cx - bw / 2;
    const hFire = ((r.karhutla || 0) / peak) * plotH;
    const hNon = (((r.industri || 0) + (r.vulkanik || 0)) / peak) * plotH;
    if (hFire > 0) {
      nodes.push(makeEl('rect', {
        x: x.toFixed(1), y: (bottom - hFire).toFixed(1),
        width: bw.toFixed(1), height: hFire.toFixed(1), fill: p.fire
      }));
    }
    if (hNon > 0) {
      nodes.push(makeEl('rect', {
        x: x.toFixed(1), y: (bottom - hFire - hNon).toFixed(1),
        width: bw.toFixed(1), height: hNon.toFixed(1), fill: p.ind
      }));
    }
    const maY = bottom - ((r.ma7 || 0) / peak) * plotH;
    maPts.push(`${cx.toFixed(1)},${maY.toFixed(1)}`);

    const showLabel = visible.length <= 14 || idx === 0 || idx === visible.length - 1 || idx % Math.ceil(visible.length / 8) === 0;
    if (showLabel) {
      const lbl = makeEl('text', {
        x: cx.toFixed(1), y: bottom + 16, 'text-anchor': 'middle',
        fill: p.label, 'font-size': 10, 'font-family': 'IBM Plex Mono, ui-monospace, monospace'
      });
      lbl.textContent = r.day.slice(5);
      nodes.push(lbl);
    }
  });

  if (maPts.length >= 2) {
    nodes.push(makeEl('polyline', {
      points: maPts.join(' '),
      fill: 'none', stroke: p.ma, 'stroke-width': 2
    }));
  }

  const dailyTicks = peak >= 2 ? [0, 0.5, 1] : [0, 1];
  for (const frac of dailyTicks) {
    const lbl = makeEl('text', {
      x: left - 6, y: (bottom - frac * plotH + 3).toFixed(1),
      'text-anchor': 'end', fill: p.label,
      'font-size': 10, 'font-family': 'IBM Plex Mono, ui-monospace, monospace'
    });
    lbl.textContent = fmtNum.format(Math.round(peak * frac));
    nodes.push(lbl);
  }

  svg.replaceChildren(...nodes);
}

function renderDiurnalChart(bins) {
  const svg = $('an-diurnal-chart');
  if (!svg) return;
  const p = palette();
  const W = 880;
  const left = 46;
  const right = W - 18;
  const top = 16;
  const bottom = 188;
  const plotW = right - left;
  const plotH = bottom - top;
  const nodes = [];

  for (const frac of [0.5, 1]) {
    const y = bottom - frac * plotH;
    nodes.push(makeEl('line', {
      x1: left, y1: y.toFixed(1), x2: right, y2: y.toFixed(1),
      stroke: p.grid, 'stroke-dasharray': '3,3', 'stroke-width': 1
    }));
  }
  nodes.push(makeEl('line', { x1: left, y1: bottom, x2: right, y2: bottom, stroke: p.grid, 'stroke-width': 1 }));

  const arr = Array.isArray(bins) && bins.length === 24
    ? bins
    : Array.from({ length: 24 }, (_, hour) => ({ hour, karhutla: 0, nonKarhutla: 0 }));

  let peak = 1;
  for (const b of arr) peak = Math.max(peak, (b.karhutla || 0) + (b.nonKarhutla || 0));

  const step = plotW / 24;
  const bw = Math.max(6, step - 5);
  arr.forEach((b, h) => {
    const x = left + h * step + (step - bw) / 2;
    const hFire = ((b.karhutla || 0) / peak) * plotH;
    const hNon = ((b.nonKarhutla || 0) / peak) * plotH;
    if (hFire > 0) {
      nodes.push(makeEl('rect', {
        x: x.toFixed(1), y: (bottom - hFire).toFixed(1),
        width: bw.toFixed(1), height: hFire.toFixed(1), fill: p.fire
      }));
    }
    if (hNon > 0) {
      nodes.push(makeEl('rect', {
        x: x.toFixed(1), y: (bottom - hFire - hNon).toFixed(1),
        width: bw.toFixed(1), height: hNon.toFixed(1), fill: p.ind
      }));
    }
    if (h % 3 === 0 || h === 23) {
      const lbl = makeEl('text', {
        x: (x + bw / 2).toFixed(1), y: bottom + 16, 'text-anchor': 'middle',
        fill: p.label, 'font-size': 10, 'font-family': 'IBM Plex Mono, ui-monospace, monospace'
      });
      lbl.textContent = `${String(h).padStart(2, '0')}`;
      nodes.push(lbl);
    }
  });

  const hasData = arr.some((b) => (b.karhutla || 0) + (b.nonKarhutla || 0) > 0);
  const ticks = hasData && peak >= 2 ? [0, 0.5, 1] : [0, 1];
  for (const frac of ticks) {
    const lbl = makeEl('text', {
      x: left - 6, y: (bottom - frac * plotH + 3).toFixed(1),
      'text-anchor': 'end', fill: p.label,
      'font-size': 10, 'font-family': 'IBM Plex Mono, ui-monospace, monospace'
    });
    lbl.textContent = hasData ? fmtNum.format(Math.round(peak * frac)) : String(frac === 0 ? 0 : '–');
    nodes.push(lbl);
  }

  svg.replaceChildren(...nodes);
}

function renderProvincesTable(rows) {
  const body = $('an-prov-body');
  if (!body) return;
  body.replaceChildren();

  if (!Array.isArray(rows) || rows.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 9;
    td.className = 'an-empty';
    td.textContent = 'Belum ada deteksi dalam 7 hari terakhir.';
    tr.append(td);
    body.append(tr);
    return;
  }

  rows.forEach((r, idx) => {
    const tr = document.createElement('tr');
    const addCell = (text, cls = '') => {
      const td = document.createElement('td');
      if (cls) td.className = cls;
      td.textContent = text;
      tr.append(td);
    };
    addCell(String(idx + 1).padStart(2, '0'), 'num');
    addCell(r.province || 'Indonesia');
    addCell(fmtNum.format(r.karhutla || 0), 'num');
    addCell(fmtNum.format(Math.round(r.unique_area_ha || 0)), 'num');
    addCell(fmtNum.format(r.peat || 0), 'num');
    addCell(fmtNum.format(r.non_karhutla || 0), 'num');
    addCell(r.frp_max ? `${Number(r.frp_max).toFixed(1)} MW` : '–', 'num');
    addCell(r.ti4_max !== null && r.ti4_max !== undefined ? `${Number(r.ti4_max).toFixed(1)} K` : '–', 'num');

    const linkTd = document.createElement('td');
    const a = document.createElement('a');
    const region = ISLAND_REGION[r.island] || 'nusantara';
    a.href = `/?region=${region}`;
    a.textContent = 'Peta →';
    linkTd.append(a);
    tr.append(linkTd);
    body.append(tr);
  });
}

function renderBrief(brief) {
  if (!brief) {
    $('an-brief-24h').textContent = 'Ringkasan 24 jam belum tersedia.';
    $('an-brief-7d').textContent = 'Ringkasan 7 hari belum tersedia.';
    return;
  }
  $('an-brief-24h').textContent = brief.text || 'Ringkasan 24 jam belum tersedia.';
  $('an-brief-7d').textContent = brief.digest_7d?.text || 'Ringkasan 7 hari belum tersedia.';
  const eng = brief.engine === 'workers-ai' ? 'Workers AI' : 'Ringkasan deterministik';
  const stamp = brief.generated_at ? ` · ${fmtWib.format(new Date(brief.generated_at * 1000))} WIB` : '';
  $('an-brief-meta').textContent = `${eng}${stamp}`;
}

async function loadAll() {
  const statusEl = $('an-status');
  const retryBtn = $('an-retry');
  statusEl.classList.remove('warn');
  statusEl.textContent = `Memuat analitik ${state.days} hari…`;
  retryBtn.hidden = true;

  const [anSettled, brSettled] = await Promise.allSettled([
    fetch(`/api/analytics?days=${state.days}`, { cache: 'no-store' }),
    fetch('/api/brief', { cache: 'no-store' })
  ]);

  if (brSettled.status === 'fulfilled' && brSettled.value.ok) {
    state.brief = await brSettled.value.json().catch(() => null);
    renderBrief(state.brief);
  } else {
    renderBrief(null);
  }

  try {
    if (anSettled.status !== 'fulfilled') throw anSettled.reason || new Error('jaringan');
    const anRes = anSettled.value;
    if (!anRes.ok) throw new Error(`HTTP ${anRes.status}`);
    state.analytics = await anRes.json();

    renderRecords(state.analytics);
    renderDailyChart(state.analytics.daily);
    renderDiurnalChart(state.analytics.diurnal_wib);
    renderProvincesTable(state.analytics.provinces_7d);

    const h = state.analytics.health?.state || 'ready';
    const stamp = state.analytics.generated_at
      ? `${fmtWib.format(new Date(state.analytics.generated_at * 1000))} WIB`
      : '';
    const note = state.analytics.using_live_fallback ? ' · agregat langsung dari 7 hari aktif' : '';
    statusEl.classList.toggle('warn', ['stale', 'partial', 'unavailable'].includes(h));
    statusEl.textContent = `Status: ${h}${stamp ? ` · diperbarui ${stamp}` : ''}${note}`;
  } catch (err) {
    statusEl.classList.add('warn');
    statusEl.textContent = `Analitik belum tersedia (${err.message || 'jaringan'}).`;
    retryBtn.hidden = false;
    renderDailyChart([]);
    renderDiurnalChart([]);
    renderProvincesTable([]);
  }
}

$('an-retry')?.addEventListener('click', loadAll);
for (const btn of document.querySelectorAll('[data-days]')) {
  btn.addEventListener('click', () => {
    state.days = Number(btn.dataset.days) || 90;
    for (const x of document.querySelectorAll('[data-days]')) {
      x.setAttribute('aria-pressed', String(x === btn));
    }
    if (state.analytics?.daily?.length && state.days <= 90) {
      renderDailyChart(state.analytics.daily);
    } else {
      loadAll();
    }
  });
}

window.addEventListener('fire-theme-change', () => {
  renderDailyChart(state.analytics?.daily || []);
  renderDiurnalChart(state.analytics?.diurnal_wib || []);
});

loadAll();
