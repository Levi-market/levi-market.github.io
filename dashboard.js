import { bindTradingDateRange } from '/trading-date-range.js';
import { fetchSite } from '/site-api.js';
import { marketUpdateWindow, watchPageUpdates } from '/live-refresh.js';

const $ = id => document.getElementById(id);
const initial = JSON.parse($('initial-market').textContent);
const integer = new Intl.NumberFormat('zh-TW');
const decimal = new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const time = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' });
const marketOf = () => new URLSearchParams(location.search).get('market') === 'otc' ? 'otc' : 'listed';
const state = { data: initial, range: 10, customRange: null, series: 'cash', institution: 'total', market: marketOf(), showAll: false, hover: null, error: false, loading: false, otcCashCheck: null, otcMarginCheck: null };
let otcRecovery = null;
const markets = {
  listed: { title: '上市', cash: 'cash', margin: 'margin' },
  otc: { title: '上櫃', cash: 'otcCash', margin: 'otcMargin' },
};
const selectedMarket = () => markets[state.market];
const cashTitles = { total: '三大法人合計', foreign: '外資買賣超', trust: '投信買賣超', dealer: '自營商買賣超' };
const series = {
  cash: {
    get title() { return cashTitles[state.institution]; },
    unit: '億元',
    read(row) {
      const amount = row[selectedMarket().cash]?.[state.institution];
      return Number.isFinite(amount) ? amount / 1e8 : null;
    },
  },
  futures: { title: '外資期貨淨部位', unit: '口', color: '#9e630e', read: row => row.futures?.net ?? null },
  margin: { title: '融資餘額', unit: '億元', color: '#645e55', read: row => row[selectedMarket().margin] ? row[selectedMarket().margin].balance / 1e5 : null },
};
const colors = { positive: '#c54d45', negative: '#237452' };

function format(value, precision = 0, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const rounded = precision ? Math.round(Math.abs(value) * 100) / 100 : Math.round(Math.abs(value));
  const sign = rounded === 0 ? '' : value < 0 ? '−' : signed ? '+' : '';
  return sign + (precision ? decimal : integer).format(rounded);
}

function signal(element, value, precision, suffix = '') {
  element.textContent = format(value, precision, true) + (Number.isFinite(value) ? suffix : '');
  element.classList.toggle('positive', value > 0);
  element.classList.toggle('negative', value < 0);
}

// Weekday closures from the TWSE annual schedules. Live data takes precedence.
// https://www.twse.com.tw/zh/trading/holiday.html
const officialClosureBackup = {
  2026: [
    '2026-01-01', '2026-02-12', '2026-02-13', '2026-02-16', '2026-02-17',
    '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-27', '2026-04-03',
    '2026-04-06', '2026-05-01', '2026-06-19', '2026-09-25', '2026-09-28',
    '2026-10-09', '2026-10-26', '2026-12-25',
  ],
  2027: [
    '2027-01-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05',
    '2027-02-08', '2027-02-09', '2027-02-10', '2027-03-01', '2027-04-05',
    '2027-04-06', '2027-04-30', '2027-06-09', '2027-09-15', '2027-09-28',
    '2027-10-11', '2027-10-25', '2027-12-24', '2027-12-31',
  ],
};

function cashPublication(feed, date, now) {
  const today = localDate.format(now);
  if (date === today) return 'published';

  const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
  const year = today.slice(0, 4);
  const liveCalendar = state.data.marketClosures;
  const closures = liveCalendar?.[0]?.startsWith(year + '-') ? liveCalendar : officialClosureBackup[year];
  const scheduled = weekday > 0 && weekday < 6 && !closures?.includes(today);
  if (scheduled && now.getTime() >= cashCutoff(today)) return 'waiting';

  const latestCompleted = state.data.rows.findLast(row => row.date < today)?.date;
  if (date && date === latestCompleted) return 'published';
  return state.data.issues?.[feed] ? 'fallback' : 'waiting';
}

const cashCutoff = date => Date.parse(date + 'T13:30:00+08:00');

function status(card, validDay, latest, key, feed, publication) {
  const node = card.querySelector('[data-status]');
  const current = publication ? publication === 'published' : validDay && validDay === latest;
  node.className = 'metric-tag' + (current ? ' current' : ' pending');
  const labels = { cash: '等待盤後資料', futures: '等待期交所資料', margin: '等候晚間公布' };
  const futuresUnavailable = !publication && key === 'futures' && state.data.issues?.[feed];
  node.textContent = current ? '已公布' : futuresUnavailable || publication === 'fallback' ? '暫用最近資料' : labels[key];
}

function paintMetrics() {
  const now = new Date();
  const rows = state.data.rows;
  const market = selectedMarket();
  const feeds = { cash: market.cash, futures: 'futures', margin: market.margin };
  const latestRow = rows.at(-1);
  const latest = latestRow?.date;
  $('cash-title').textContent = market.title + '三大法人買賣超';
  $('margin-title').textContent = market.title + '融資餘額';
  $('market-date').textContent = latest?.replaceAll('-', '/') ?? '—';
  $('last-checked').textContent = state.loading ? '正在查詢' : state.error ? '更新未完成' : state.data.checkedAt
    ? '查詢 ' + (localDate.format(new Date()) === localDate.format(new Date(state.data.checkedAt)) ? '' : localDate.format(new Date(state.data.checkedAt)).slice(5).replace('-', '/') + ' ') + time.format(new Date(state.data.checkedAt))
    : '';
  const notice = $('notice');
  notice.hidden = !state.error;
  notice.textContent = state.error ? '暫時無法查詢最新資料，以下保留最近取得的官方數字。' : '';

  for (const key of Object.keys(series)) {
    const feed = feeds[key];
    const available = rows.filter(row => row[feed]);
    const card = $(key + '-card');
    const row = available.at(-1);
    const date = row?.date;
    const report = row?.[feed];
    const value = card.querySelector('[data-value]');
    const note = card.querySelector('[data-note]');
    const publication = key === 'cash' ? cashPublication(feed, date, now)
      : key === 'futures' && report?.net === 0 ? 'waiting' : null;
    status(card, date, latest, key, feed, publication);
    const day = date ? date.slice(5).replace('-', '/') + ' · ' : '';
    if (key === 'cash') {
      signal(value, report ? report.total / 1e8 : null, 2);
      const coverage = state.market === 'otc'
        ? ['上櫃股票', report?.block === undefined ? '' : report.block ? '含鉅額' : '初報 · 不含鉅額'].filter(Boolean).join(' · ')
        : report?.block ? '含鉅額交易' : '盤後初報 · 不含鉅額';
      note.textContent = day + (report ? coverage : market.title + '市場 · 三大法人合計');
      if (feed === 'otcCash') {
        const check = state.otcCashCheck?.date === localDate.format(now) ? state.otcCashCheck.status : null;
        const messages = {
          checking: '正在向櫃買中心查詢',
          recovering: '正在自動補查今日上櫃法人金額，無需重複更新',
          pending: '櫃買中心尚無可核對的當日資料',
          unavailable: report ? '櫃買中心暫時無法查詢，保留已核對資料' : '櫃買中心暫時無法查詢',
        };
        const sourceStatus = publication === 'published' && check !== 'checking'
          ? null : check ?? (state.data.issues?.otcCash ? 'unavailable' : null);
        const recovering = otcRecovery?.date === localDate.format(now) && date !== otcRecovery.date;
        const message = messages[recovering ? 'recovering' : sourceStatus];
        if (message) note.textContent += ' · ' + message;
      }
      for (const category of ['foreign', 'trust', 'dealer']) signal($(category), report ? report[category] / 1e8 : null, 2);
    } else if (key === 'futures') {
      const net = report?.net;
      const prev = available.at(-2)?.futures?.net;
      $('futures-title').textContent = net < 0 || net === undefined ? '外資台指期淨空單' : net > 0 ? '外資台指期淨多單' : '外資台指期淨部位';
      value.textContent = format(net === undefined ? null : Math.abs(net));
      note.textContent = day + '大台（TX）未平倉';
      const change = Number.isFinite(net) && Number.isFinite(prev) ? (net - prev) * (net < 0 ? -1 : 1) : null;
      signal($('futures-change'), change, 0, ' 口');
      spark($('futures-mini'), available.slice(-10).map(item => net < 0 ? -item.futures.net : item.futures.net), series.futures.color);
    } else {
      value.textContent = format(report ? report.balance / 1e5 : null, 2);
      note.textContent = day + market.title + '市場 · 今日餘額';
      if (state.market === 'otc' && state.otcMarginCheck?.date === state.data.today) {
        const messages = {checking:'正在向櫃買中心重新查詢', verified:'已向櫃買中心核對', saved:'已同步當日資料',
          pending:'櫃買中心尚無可核對的當日資料', unavailable:'櫃買中心暫時無法查詢'};
        note.textContent += ' · ' + messages[state.otcMarginCheck.sourceStatus];
      }
      signal($('margin-change'), report ? (report.balance - report.previous) / 1e5 : null, 2, ' 億元');
      spark($('margin-mini'), available.slice(-10).map(item => item[feed].balance), series.margin.color);
    }
  }
}

function canvasFrame(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return null;
  const scale = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  return { width, height, ctx };
}

function spark(canvas, values, color) {
  const frame = canvasFrame(canvas);
  if (!frame || values.length < 2) return;
  const { width, height, ctx } = frame;
  const low = Math.min(...values);
  const span = Math.max(1, Math.max(...values) - low);
  const points = values.map((value, index) => [3 + index * (width - 6) / (values.length - 1), height - 4 - (value - low) / span * (height - 8)]);
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, color + '35');
  gradient.addColorStop(1, color + '00');
  ctx.beginPath();
  ctx.moveTo(points[0][0], height);
  points.forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.lineTo(points.at(-1)[0], height);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.lineWidth = 1.8;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.stroke();
}

function drawLine(ctx, x1, y1, x2, y2, color, dash = []) {
  ctx.beginPath();
  ctx.setLineDash(dash);
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.setLineDash([]);
}

function lineSeries(ctx, points, color, base) {
  const runs = [];
  let run = [];
  for (const point of points) {
    if (point.y === null) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push(point);
  }
  if (run.length) runs.push(run);
  for (const part of runs) {
    if (part.length > 1) {
      const gradient = ctx.createLinearGradient(0, 12, 0, base);
      gradient.addColorStop(0, color + '31');
      gradient.addColorStop(1, color + '03');
      ctx.beginPath();
      ctx.moveTo(part[0].x, base);
      part.forEach(point => ctx.lineTo(point.x, point.y));
      ctx.lineTo(part.at(-1).x, base);
      ctx.fillStyle = gradient;
      ctx.fill();
    }
    ctx.beginPath();
    part.forEach((point, i) => i ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
    ctx.lineWidth = 2.3;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.stroke();
    for (const point of part) {
      ctx.beginPath();
      ctx.arc(point.x, point.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
}

function chartRows() {
  const rows = state.data.rows;
  if (!state.customRange) return rows.slice(-state.range);
  const { start, end } = state.customRange;
  return rows.filter(row => row.date >= start && row.date <= end);
}

const dateRange = bindTradingDateRange($('custom-range'), range => {
  state.customRange = range;
  state.hover = null;
  state.showAll = false;
  paintHistoryAndChart();
});

let geometry = null;
function drawChart() {
  const frame = canvasFrame($('trend-chart'));
  if (!frame) return;
  const { ctx, width, height } = frame;
  const rows = chartRows();
  const selected = series[state.series];
  const values = rows.map(selected.read);
  const present = values.filter(Number.isFinite);
  const tooltip = $('chart-tooltip');
  tooltip.hidden = true;
  $('chart-empty').hidden = present.length > 0;
  geometry = null;
  if (!present.length) return;

  const bars = state.series === 'cash';
  const low = bars ? Math.min(0, ...present) : Math.min(...present);
  const high = bars ? Math.max(0, ...present) : Math.max(...present);
  const spread = (high - low) || Math.max(Math.abs(high) * .05, 4);
  const magnitude = 10 ** Math.floor(Math.log10(spread / 4));
  const step = Math.max(1, ([1, 2, 2.5, 5, 10].find(factor => factor * magnitude >= spread / 4) ?? 10) * magnitude);
  const min = Math.floor((low - (bars ? 0 : spread * .08)) / step) * step;
  const max = Math.max(min + step, Math.ceil((high + (bars ? 0 : spread * .08)) / step) * step);
  const left = state.series === 'futures' ? 69 : 56;
  const right = width - 12;
  const top = 20;
  const bottom = height - 28;
  const spacing = (right - left) / rows.length;
  const scaleY = value => bottom - (value - min) / (max - min) * (bottom - top);
  geometry = { left, spacing, rows };
  ctx.font = '11px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (let tick = min; tick <= max + step * .001; tick += step) {
    const zero = Math.abs(tick) < 1e-8;
    const y = scaleY(tick);
    ctx.fillStyle = '#645f57';
    ctx.fillText(format(zero ? 0 : tick, 0), left - 7, y);
    drawLine(ctx, left, y, right, y, zero ? '#aaa295' : '#e5dfd3', zero ? [] : [4, 3]);
  }

  const labelStep = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor((right - left) / 50))));
  ctx.textAlign = 'center';
  const points = rows.map((row, index) => {
    const x = left + (index + .5) * spacing;
    if (index === rows.length - 1 || (index % labelStep === 0 && rows.length - 1 - index >= labelStep)) {
      ctx.fillStyle = '#645f57';
      ctx.fillText(row.date.slice(5).replace('-', '/'), x, bottom + 15);
    }
    return { x, y: values[index] === null ? null : scaleY(values[index]), value: values[index], date: row.date };
  });

  if (bars) {
    for (const point of points) {
      if (point.y === null) continue;
      const zero = scaleY(0);
      const barWidth = Math.min(29, spacing * .63);
      ctx.fillStyle = point.value < 0 ? colors.negative : colors.positive;
      ctx.beginPath();
      ctx.roundRect(point.x - barWidth / 2, Math.min(zero, point.y), barWidth, Math.max(1, Math.abs(zero - point.y)), 2);
      ctx.fill();
    }
  } else {
    lineSeries(ctx, points, selected.color, bottom);
  }

  const point = points[state.hover];
  if (point) {
    drawLine(ctx, point.x, top, point.x, bottom, '#708777', [3, 4]);
    const date = document.createElement('span');
    date.textContent = point.date.replaceAll('-', '/') + ' · ' + selected.title;
    const reading = document.createElement('strong');
    reading.textContent = point.value === null ? '暫無資料' : format(point.value, state.series === 'futures' ? 0 : 2, state.series !== 'margin') + ' ' + selected.unit;
    tooltip.replaceChildren(date, reading);
    tooltip.hidden = false;
    tooltip.style.left = Math.max(2, Math.min(point.x + 11, width - tooltip.offsetWidth - 2)) + 'px';
    tooltip.style.top = Math.max(2, Math.min(height - tooltip.offsetHeight - 2, Math.max(top + 3, (point.y ?? top) - 32))) + 'px';
  }
}

function paintLegend() {
  $('institution-switch').hidden = state.series !== 'cash';
  const content = state.series === 'cash'
    ? [[colors.positive, '買超'], [colors.negative, '賣超'], [null, '億元']]
    : [[series[state.series].color, series[state.series].title], [null, series[state.series].unit]];
  $('chart-legend').replaceChildren(...content.map(([color, label]) => {
    const item = document.createElement('span');
    if (color) {
      const swatch = document.createElement('i');
      swatch.style.setProperty('--swatch', color);
      item.append(swatch);
    }
    item.append(label);
    return item;
  }));
}

function paintHistory() {
  const market = selectedMarket();
  $('history-caption').textContent = market.title + '現貨與臺股期貨';
  const rows = chartRows().toReversed();
  const toggle = $('toggle-history');
  toggle.hidden = rows.length <= 5;
  toggle.setAttribute('aria-expanded', String(state.showAll));
  toggle.textContent = state.showAll ? '收合明細' : '顯示 ' + rows.length + ' 個交易日';
  const body = $('history-rows');
  body.replaceChildren();
  if (!rows.length) {
    const td = body.insertRow().insertCell();
    td.colSpan = 7;
    td.className = 'no-history';
    td.textContent = '暫無交易日資料';
    return;
  }
  for (const row of rows.slice(0, state.showAll ? rows.length : 5)) {
    const tr = body.insertRow();
    const date = document.createElement('th');
    date.scope = 'row';
    date.textContent = row.date.replaceAll('-', '/');
    tr.append(date);
    const cash = row[market.cash];
    const margin = row[market.margin];
    const values = [
      ...['foreign', 'trust', 'dealer', 'total'].map(key => cash ? cash[key] / 1e8 : null),
      row.futures?.net ?? null,
      margin ? margin.balance / 1e5 : null,
    ];
    values.forEach((value, index) => {
      const cell = tr.insertCell();
      if (index < 4) signal(cell, value, 2);
      else if (index === 4) signal(cell, value, 0);
      else cell.textContent = format(value, 2);
      if (value === null) {
        cell.classList.add('missing');
        cell.setAttribute('aria-label', '尚無資料');
      }
    });
  }
}

function paintHistoryAndChart() {
  state.customRange = dateRange.paint(state.data.rows.map(row => row.date), state.customRange);
  const rows = chartRows();
  const label = state.series === 'futures' ? '臺股期貨' : selectedMarket().title + '市場';
  $('chart-caption').textContent = label + (state.customRange ? ' · ' : ' · 近 ') + rows.length + ' 個交易日';
  drawChart();
  paintHistory();
}

const marketButtons = document.querySelectorAll('[data-market]');
function paintMarketSwitch() {
  marketButtons.forEach(button => button.setAttribute('aria-pressed', button.dataset.market === state.market));
}
marketButtons.forEach(button => button.addEventListener('click', () => {
  state.market = button.dataset.market;
  state.hover = null;
  const url = new URL(location.href);
  if (state.market === 'otc') url.searchParams.set('market', 'otc');
  else url.searchParams.delete('market');
  history.replaceState(null, '', url);
  paintMarketSwitch();
  paintMetrics();
  paintHistoryAndChart();
}));
paintMarketSwitch();

document.querySelectorAll('[data-series]').forEach(button => button.addEventListener('click', () => {
  state.series = button.dataset.series;
  state.hover = null;
  document.querySelectorAll('[data-series]').forEach(choice => choice.setAttribute('aria-pressed', choice === button));
  paintLegend();
  paintHistoryAndChart();
}));
const institutionButtons = document.querySelectorAll('[data-institution]');
institutionButtons.forEach(button => button.addEventListener('click', () => {
  state.institution = button.dataset.institution;
  state.hover = null;
  institutionButtons.forEach(choice => choice.setAttribute('aria-pressed', choice === button));
  drawChart();
}));
document.querySelectorAll('[data-range]').forEach(button => button.addEventListener('click', () => {
  if (button.dataset.range === 'custom') {
    const rows = chartRows();
    state.customRange = { start: rows[0]?.date, end: rows.at(-1)?.date };
  } else {
    state.customRange = null;
    state.range = Number(button.dataset.range);
  }
  state.hover = null;
  state.showAll = false;
  document.querySelectorAll('[data-range]').forEach(choice => choice.setAttribute('aria-pressed', choice === button));
  paintHistoryAndChart();
}));
$('toggle-history').addEventListener('click', () => {
  state.showAll = !state.showAll;
  paintHistory();
});

const chart = $('trend-chart');
function inspectChartDate(event) {
  if (!geometry) return;
  const localX = event.clientX - chart.getBoundingClientRect().left;
  const index = Math.floor((localX - geometry.left) / geometry.spacing);
  const selected = index >= 0 && index < geometry.rows.length ? index : null;
  if (selected !== state.hover) {
    state.hover = selected;
    drawChart();
  }
}
chart.addEventListener('pointermove', inspectChartDate);
chart.addEventListener('pointerdown', inspectChartDate);
function leaveChart() {
  if (state.hover === null) return;
  state.hover = null;
  drawChart();
}
chart.addEventListener('pointerleave', event => {
  if (event.pointerType !== 'touch') leaveChart();
});
chart.addEventListener('blur', leaveChart);
chart.addEventListener('keydown', event => {
  if (!geometry) return;
  if (event.key === 'Escape') return leaveChart();
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const last = geometry.rows.length - 1;
  const delta = event.key === 'ArrowLeft' ? -1 : 1;
  state.hover = state.hover === null ? (delta < 0 ? last : 0) : Math.max(0, Math.min(last, state.hover + delta));
  drawChart();
});

// Poll only the saved stock totals. A slow TPEx response must not block TWSE or trigger repeated full queries.
function recoverOtcCash() {
  const now = new Date();
  const date = localDate.format(now);
  const start = Date.parse(date + 'T14:45:00+08:00');
  const row = () => state.data.rows.find(item => item.date === date);
  const missing = () => state.data.today === date && localDate.format(new Date()) === date &&
    !row()?.otcCash && (row()?.cash || row()?.futures);
  if (document.hidden || otcRecovery || now < start || now >= Date.parse(date + 'T22:00:00+08:00') || !missing()) return;
  const delays = [10000, 15000, 25000, 40000, 60000];
  const task = {date, timer:null};
  otcRecovery = task;
  paintMetrics();
  const finish = () => {
    clearTimeout(task.timer);
    if (otcRecovery === task) otcRecovery = null;
    paintMetrics();
  };
  async function check(method) {
    if (document.hidden || !missing()) return finish();
    let data;
    try {
      const response = await fetchSite('/api/market?scope=otc-cash', {
        method, cache:'no-store', signal:AbortSignal.timeout(13000),
      });
      if (response.ok) data = await response.json();
    } catch {
      // A lost acknowledgement must not trigger another POST. Read the saved report instead.
    }
    if (!missing() || (data && data.date !== date)) return finish();
    const report = data?.report;
    if (report?.scope === 'stocks' && [report.foreign,report.trust,report.dealer,report.total].every(Number.isSafeInteger) &&
        report.foreign + report.trust + report.dealer === report.total) {
      const current = row();
      current.otcCash = report;
      if (data.verifiedAt) current.verifiedAt = {...current.verifiedAt, otcCash:data.verifiedAt};
      state.otcCashCheck = null;
      if (state.data.issues) state.data.issues.otcCash = false;
      finish();
      paintHistoryAndChart();
      return;
    }
    if (!delays.length || (method === 'POST' && ['limit','waiting'].includes(data?.sourceStatus))) return finish();
    task.timer = setTimeout(() => check('GET'), delays.shift());
  }
  void check('POST');
}

async function refresh(manual = false) {
  if (state.loading) return;
  state.loading = true;
  $('refresh').disabled = true;
  $('last-checked').textContent = '正在查詢';
  const manualOtc = manual && state.market === 'otc';
  if (manualOtc) state.otcCashCheck = {date:state.data.today, status:'checking'};
  const otc = manualOtc ? checkOtcMargin(true) : null;
  try {
    const response = await fetchSite(manual ? '/api/market?refresh=1' : '/api/market', { cache: 'no-store', signal: AbortSignal.timeout(26000) });
    if (!response.ok) throw new Error('Market service');
    const data = await response.json();
    if (!data.rows?.length) throw new Error('Empty market service');
    data.marketClosures ??= state.data.marketClosures;
    if (Object.values(data.issues ?? {}).some(Boolean)) {
      const rows = new Map(state.data.rows.map(row => [row.date, row]));
      for (const row of data.rows) rows.set(row.date, { ...rows.get(row.date), ...row });
      data.rows = [...rows.values()].filter(row => row.date >= data.rows[0].date).sort((a, b) => a.date.localeCompare(b.date));
    }
    // A dashboard fetch started before the independent readback may finish after it.
    const current = data.rows.find(row => row.date === data.today);
    const prior = state.data.rows.find(row => row.date === data.today);
    if (prior?.otcCash?.scope === 'stocks' && (!current?.otcCash ||
        (prior.otcCash.block && !current.otcCash.block) ||
        (prior.otcCash.block === current.otcCash.block &&
         (prior.verifiedAt?.otcCash ?? '') > (current.verifiedAt?.otcCash ?? '')))) {
      const target = current ?? {date:data.today};
      target.otcCash = prior.otcCash;
      target.verifiedAt = {...target.verifiedAt, otcCash:prior.verifiedAt?.otcCash};
      if (!current) data.rows.push(target);
    }
    state.data = data;
    state.error = false;
    recoverOtcCash();
    if (manualOtc) {
      const today = data.rows.find(row => row.date === data.today);
      const status = data.issues?.otcCash ? 'unavailable' : today?.otcCash ? null : 'pending';
      state.otcCashCheck = status ? {date:data.today, status} : null;
    }
  } catch {
    state.error = true;
    if (manualOtc) state.otcCashCheck = {date:state.data.today, status:'unavailable'};
  } finally {
    if (otc) {
      paintMetrics();
      applyOtcMargin(await otc);
    }
    state.loading = false;
    $('refresh').disabled = false;
    paintMetrics();
    paintHistoryAndChart();
  }
}

const taipeiHour = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Taipei', hour:'2-digit', hourCycle:'h23'});
let otcMarginRequest = null;

function applyOtcMargin(result) {
  if (!result || result.date !== state.data.today) return;
  state.otcMarginCheck = result;
  if (!result.report) return;
  const row = state.data.rows.find(item => item.date === result.date);
  if (row) row.otcMargin = result.report;
  else state.data.rows.push({date:result.date, otcMargin:result.report});
  if (state.data.issues) state.data.issues.otcMargin = false;
}

async function checkOtcMargin(manual = false) {
  const {today, rows} = state.data;
  const hour = Number(taipeiHour.format(new Date()));
  if (!manual && (document.hidden || otcMarginRequest || state.loading || hour < 16 || hour >= 22 ||
      !rows.some(row => row.date === today && (row.otcCash || row.cash) && !row.otcMargin))) return;
  if (manual) {
    state.otcMarginCheck = {date:today, sourceStatus:'checking'};
    paintMetrics();
  }
  const request = fetchSite('/api/market?scope=otc-margin' + (manual ? '&refresh=1' : ''), {cache:'no-store', signal:AbortSignal.timeout(10000)})
    .then(response => {
      if (!response.ok) throw new Error('OTC margin unavailable');
      return response.json();
    }).catch(() => ({date:today, report:null, sourceStatus:'unavailable'}));
  otcMarginRequest = request;
  const result = await request;
  if (otcMarginRequest === request) {
    otcMarginRequest = null;
    applyOtcMargin(result);
    paintMetrics();
    paintHistoryAndChart();
  }
  return result;
}

$('refresh').addEventListener('click', () => refresh(true));

function scheduleCashStatus() {
  const now = new Date();
  const today = localDate.format(now);
  const cutoff = cashCutoff(today);
  const tomorrow = Date.parse(today + 'T00:00:00+08:00') + 86400000;
  setTimeout(() => {
    paintMetrics();
    scheduleCashStatus();
  }, (now.getTime() < cutoff ? cutoff : tomorrow) - now.getTime());
}

scheduleCashStatus();
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    paintMetrics();
    recoverOtcCash();
  }
});
watchPageUpdates(async () => {
  await refresh();
  await checkOtcMargin();
}, () => marketUpdateWindow().active ? 180000 : 900000);
window.addEventListener('pageshow', event => {
  if (event.persisted) refresh();
});
new ResizeObserver(() => { paintMetrics(); drawChart(); }).observe($('chart-area'));
paintMetrics();
paintLegend();
paintHistoryAndChart();
refresh();
