import { marketUpdateWindow, watchPageUpdates } from '/live-refresh.js';
import { fetchSite } from '/site-api.js';

const byId = id => document.getElementById(id);
const names = { all: '全市場', listed: '上市', otc: '上櫃', foreign: '外資', trust: '投信', margin: '融資增加', 'margin-decrease': '融資減少' };
const marginDirections = { margin: 1, 'margin-decrease': -1 };
const state = { data: null, market: 'all', days: '1', category: 'foreign', unit: 'amount', marginSort: 'lots', includeEtf: true };
const decimal = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 3 });
const currency = new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isEtf = code => /^00(?:\d{2,4}|\d{3}[A-Z])$/.test(code);
const pageSize = 20;

function make(tag, content) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  return node;
}

function numberCell(value, format, signed = false, suffix = '') {
  if (!Number.isFinite(value)) return make('td', '—');
  const node = make('td', (signed && value > 0 ? '+' : '') + format.format(value) + suffix);
  if (signed && value) node.className = value > 0 ? 'positive' : 'negative';
  return node;
}

function getRankings() {
  const marginDirection = marginDirections[state.category];
  const report = marginDirection ? state.data?.margin
    : state.category === 'trust' ? state.data?.trust ?? state.data?.flow : state.data?.flow;
  const waitingForPrices = state.unit === 'amount' && !marginDirection
    && report?.rows.some(row => row[state.category])
    && !report.rows.some(row => row[state.category] && Number.isFinite(row[state.category + 'Amount']));
  const amount = state.unit === 'amount' && !waitingForPrices;
  const rows = [];
  for (const item of report?.rows ?? []) {
    const etf = isEtf(item.code);
    if (!state.includeEtf && etf) continue;
    if (marginDirection) {
      if (!(item.lots * marginDirection > 0)) continue;
      const score = state.marginSort === 'amount' ? item.estimate : item.lots;
      rows.push({ ...item, etf, score });
    } else {
      const score = amount ? item[state.category + 'Amount'] : item[state.category] / 1000;
      if (!Number.isFinite(score) || score === 0) continue;
      rows.push({ ...item, etf, score });
    }
  }
  const marginRows = marginDirection ? rows.sort((a, b) =>
    marginDirection * ((b.score ?? 0) - (a.score ?? 0)) || a.code.localeCompare(b.code)) : [];
  const buys = marginDirection ? [] : rows.filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  const sells = marginDirection ? [] : rows.filter(row => row.score < 0)
    .sort((a, b) => a.score - b.score || a.code.localeCompare(b.code));
  return { report, marginDirection, marginRows, amount, waitingForPrices, buys, sells };
}

function rankBoard(title, rows, unit, marginDirection, amount) {
  const article = make('article');
  article.className = 'panel rank-board';
  const heading = make('h3', title);
  heading.append(make('span', rows.length + ' 檔'));
  article.append(heading);
  if (!rows.length) {
    const empty = make('p', '這組條件暫無資料');
    empty.className = 'rank-empty';
    article.append(empty);
    return article;
  }
  const scroll = make('div');
  scroll.className = 'table-scroll';
  scroll.tabIndex = 0;
  scroll.setAttribute('role','region');
  scroll.setAttribute('aria-label',title);
  const table = make('table');
  if (marginDirection) table.className = 'rank-margin';
  const head = table.createTHead().insertRow();
  const period = state.days !== '1';
  const columns = marginDirection
    ? [['名次'], ['標的'], [marginDirection < 0 ? '減少張數' : '增加張數', 'lots'], ['部位估算（萬元）', 'amount'],
        [period ? '期初餘額（張）' : '前日餘額（張）'], [period ? '期末餘額（張）' : '今日餘額（張）']]
    : [['名次'], ['標的'], [unit]];
  columns.push(['收盤價（元）'], ['漲跌幅']);
  for (const [label, sort] of columns) {
    const th = make('th');
    th.scope = 'col';
    if (sort) {
      const button = make('button', label);
      button.className = 'rank-sort';
      button.id = 'margin-sort-' + sort;
      button.type = 'button';
      if (state.marginSort === sort) th.setAttribute('aria-sort', marginDirection < 0 ? 'ascending' : 'descending');
      button.addEventListener('click', () => {
        if (state.marginSort === sort) return;
        state.marginSort = sort;
        paintRanks();
        byId(button.id)?.focus();
      });
      th.append(button);
    } else {
      th.textContent = label;
    }
    head.append(th);
  }
  const body = table.createTBody();
  let offset = 0;
  const more = make('button');
  more.className = 'table-toggle rank-more';
  more.type = 'button';

  function appendRows() {
    for (const item of rows.slice(offset, offset + pageSize)) {
      const row = body.insertRow();
      row.insertCell().textContent = ++offset;
      const name = make('span', item.name);
      name.className = 'rank-security';
      name.append(make('small', item.code));
      if (item.venue) name.append(make('small', names[item.venue]));
      if (item.etf) {
        const label = make('small', 'ETF');
        label.className = 'rank-etf-tag';
        name.append(label);
      }
      row.insertCell().append(name);
      if (marginDirection) {
        row.append(numberCell(item.lots, decimal, true), numberCell(item.estimate, currency, true),
          numberCell(item.previous, decimal), numberCell(item.balance, decimal));
      } else {
        row.append(numberCell(item.score, amount ? currency : decimal, true));
      }
      row.append(numberCell(item.close, currency), numberCell(item.change, currency, true, '%'));
    }
    more.hidden = offset === rows.length;
    more.textContent = '再顯示 ' + Math.min(pageSize, rows.length - offset) + ' 檔';
  }

  more.addEventListener('click', appendRows);
  appendRows();
  scroll.append(table);
  article.append(scroll, more);
  return article;
}

function paintRanks() {
  const { report, marginDirection, marginRows, amount, waitingForPrices, buys, sells } = getRankings();
  byId('rank-unit').hidden = Boolean(marginDirection);
  byId('rank-heading').textContent = names[state.market] + names[state.category] + (marginDirection ? '' : '買賣超');
  const period = state.days !== '1';
  const displayDate = value => value?.replaceAll('-', '/') ?? '—';
  byId('rank-date-label').textContent = period ? '排行區間' : '排行交易日';
  byId('rank-date').textContent = report ? (period ? displayDate(report.start) + ' – ' : '') + displayDate(report.date) : '—';
  const change = marginDirection < 0 ? '減少' : '增加';
  const notes = [marginDirection ? (period ? '部位估算＝區間' + change + '股數 × 期末收盤價' : '部位估算＝' + change + '股數 × 當日收盤價') :
    amount ? '淨買賣股數 × 當日收盤價' : '每 1,000 股或受益權單位為 1 張'];
  if (period) notes.push('逐日加總，行情採區間最後一個交易日');
  if (report?.available < report?.requested) notes.push('取得 ' + report.available + '／' + report.requested + ' 個交易日資料');
  if (state.category === 'trust' && report?.roundedOtcTrust) notes.push('部分上櫃資料依櫃買中心投信彙總表，採整張數');
  if (waitingForPrices) notes.push('收盤行情待更新，先顯示張數排行');
  byId('rank-note').textContent = notes.join(' · ');
  if (!state.data) {
    byId('rank-tables').replaceChildren();
    return;
  }
  const unit = amount ? (period ? '累計估算（萬元）' : '估算金額（萬元）') : (period ? '累計買賣超（張）' : '淨買賣超（張）');
  const tables = marginDirection
    ? [rankBoard(names[state.category] + '排行', marginRows, unit, marginDirection, amount)]
    : [rankBoard('買超排行', buys, unit, 0, amount), rankBoard('賣超排行', sells, unit, 0, amount)];
  byId('rank-tables').replaceChildren(...tables);
}

for (const key of ['market', 'category', 'unit', 'days']) {
  const buttons = document.querySelectorAll('[data-' + key + ']');
  buttons.forEach(button => button.addEventListener('click', () => {
    if (state[key] === button.dataset[key]) return;
    state[key] = button.dataset[key];
    buttons.forEach(choice => choice.setAttribute('aria-pressed', String(choice === button)));
    if (key === 'market' || key === 'days') loadRanks(checkingOnEntry ? 'auto' : 'saved');
    else {
      paintRanks();
      showPendingStatus();
      checkPendingRankings();
    }
  }));
}

const etfButton = byId('rank-etf');
etfButton.addEventListener('click', () => {
  state.includeEtf = !state.includeEtf;
  etfButton.querySelector('span').textContent = state.includeEtf ? '含 ETF' : '不含 ETF';
  etfButton.setAttribute('aria-pressed', String(state.includeEtf));
  paintRanks();
});

const refresh = byId('rank-refresh');
const status = byId('rank-status');
const checked = byId('rank-checked');
const queryTime = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const checkInterval = 120000;
const periodCache = new Map();
let lastQuery = '';
let loading;
let checkingOnEntry = false;
let lastAutoCheck = 0;
const pendingMessage = '目前顯示最近已公布的排行。頁面會自動補查。';

function pendingInstitutionDate() {
  const {today, active} = marketUpdateWindow(marginDirections[state.category] ? 16 : 15);
  return active && getRankings().report?.date !== today ? today : null;
}

function showPendingStatus() {
  if (state.data && pendingInstitutionDate()) {
    status.hidden = false;
    status.textContent = pendingMessage;
  } else if (status.textContent === pendingMessage) {
    status.hidden = true;
  }
}

function checkPendingRankings() {
  if (document.hidden || loading || !pendingInstitutionDate() || Date.now() - lastAutoCheck < checkInterval) return;
  loadRanks('watch');
}

async function fetchRanks(key, mode, signal) {
  const query = mode === 'saved' ? key : key + '&refresh=' + (mode === 'manual' ? '1' : 'auto');
  const response = await fetchSite('/api/institutions?' + query, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(42000)]),
  });
  if (!response.ok) throw new Error('Rankings unavailable');
  return response.json();
}

async function loadRanks(mode) {
  const manual = mode === 'manual';
  const watching = mode === 'watch';
  const key = 'market=' + state.market + '&days=' + state.days;
  const saved = periodCache.get(key);
  loading?.abort();
  state.data = saved ?? null;
  if (!watching) paintRanks();
  if (saved && mode === 'saved') {
    loading = null;
    refresh.disabled = false;
    status.hidden = true;
    checked.textContent = lastQuery;
    showPendingStatus();
    checkPendingRankings();
    return;
  }
  const request = new AbortController();
  loading = request;
  if (mode !== 'saved') lastAutoCheck = Date.now();
  if (!watching) {
    refresh.disabled = true;
    status.hidden = false;
    checked.textContent = '正在查詢';
    status.textContent = manual || (mode === 'auto' && saved) ? '正在查詢最新日報' : '正在載入排行';
  }
  try {
    if (mode === 'auto' && !saved) {
      const previous = await fetchRanks(key, 'saved', request.signal).catch(() => null);
      if (loading !== request) return;
      if (previous) {
        periodCache.set(key, previous);
        state.data = previous;
        paintRanks();
      }
      status.textContent = '正在查詢最新日報';
    }
    const data = await fetchRanks(key, mode, request.signal);
    if (loading !== request) return;
    if (mode !== 'saved') periodCache.clear();
    periodCache.set(key, data);
    state.data = data;
    if (!watching || JSON.stringify(saved) !== JSON.stringify(data)) paintRanks();
    lastQuery = '查詢 ' + queryTime.format(new Date());
    checked.textContent = lastQuery;
    status.hidden = !manual;
    if (manual) {
      const date = getRankings().report?.date?.replaceAll('-', '/');
      status.textContent = date ? '已查詢，最新可用日報為 ' + date + '。' : '已查詢，目前沒有可用日報。';
    }
    showPendingStatus();
  } catch {
    if (loading !== request) return;
    checked.textContent = '更新未完成';
    status.textContent = state.data ? '暫時無法重新查詢，畫面保留上次載入的排行。' : '暫時無法載入排行，請點「更新資料」重試。';
  } finally {
    if (loading === request) {
      loading = null;
      checkingOnEntry = false;
      refresh.disabled = false;
      if (mode === 'saved') checkPendingRankings();
    }
  }
}

function openRankings() {
  checkingOnEntry = true;
  loadRanks('auto');
}

refresh.addEventListener('click', () => loadRanks('manual'));
window.addEventListener('pageshow', event => {
  if (event.persisted) openRankings();
});
watchPageUpdates(() => {
  if (!loading) return loadRanks('watch');
}, () => pendingInstitutionDate() ? checkInterval : 900000);
openRankings();
