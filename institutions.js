import { marketUpdateWindow, watchPageUpdates } from '/live-refresh.js';
import { fetchSite } from '/site-api.js';

const byId = id => document.getElementById(id);
const names = { all: '全市場', listed: '上市', otc: '上櫃', foreign: '外資', trust: '投信', margin: '融資增加', 'margin-decrease': '融資減少', intersection: '三方交集' };
const marginDirections = { margin: 1, 'margin-decrease': -1 };
const initialCategory = new URLSearchParams(location.search).get('view') === 'intersection' ? 'intersection' : 'foreign';
const state = { data: null, market: 'all', days: '1', category: initialCategory, unit: 'amount', marginSort: 'lots', includeEtf: true };
const intersectionSort = { buy: 'total', sell: 'total' };
const decimal = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 3 });
const currency = new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const smallAmount = new Intl.NumberFormat('zh-TW', { maximumSignificantDigits: 2 });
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

function amountCell(valueInTenThousands) {
  const amount = Number.isFinite(valueInTenThousands) ? valueInTenThousands / 10000 : null;
  const format = Math.abs(amount) < 0.01 && amount ? smallAmount : currency;
  return numberCell(amount, format, true);
}

function getRankings() {
  if (state.category === 'intersection') {
    const report = state.data?.intersection;
    const amount = state.unit === 'amount';
    let omitted = 0;
    function availableRows(rows = []) {
      return rows.flatMap(item => {
        const etf = isEtf(item.code);
        if (!state.includeEtf && etf) return [];
        const score = amount ? item.totalAmount : (item.foreign + item.trust) / 1000;
        if (Number.isFinite(score)) return [{ ...item, etf, score }];
        omitted++;
        return [];
      });
    }
    const buys = availableRows(report?.rows);
    const sells = availableRows(report?.sellRows);
    return { report, amount, buys, sells, omitted };
  }
  const marginDirection = marginDirections[state.category];
  const report = marginDirection ? state.data?.margin
    : state.category === 'trust' ? state.data?.trust : state.data?.flow;
  const waitingForPrices = state.unit === 'amount' && !marginDirection
    && report?.rows.some(row => row[state.category])
    && (selectedVenues().some(venue => state.data.coverage?.[venue]?.[state.category] === report.date &&
        state.data.coverage[venue][state.category + 'PricesMissing']) ||
      !report.rows.some(row => row[state.category] && Number.isFinite(row[state.category + 'Amount'])));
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

function rankBoard(title, rows, unit, marginDirection, amount, side) {
  const intersection = Boolean(side);
  const selling = side === 'sell';
  const selectedSort = intersectionSort[side];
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
  if (intersection) table.className = 'rank-intersection';
  const head = table.createTHead().insertRow();
  const period = state.days !== '1';
  const action = selling ? '賣超' : '買超';
  const finance = selling ? '減少' : '增加';
  const columns = marginDirection
    ? [['名次'], ['標的'], [marginDirection < 0 ? '減少張數' : '增加張數', 'lots'], ['部位估算（億元）', 'amount'],
        [period ? '期初餘額（張）' : '前日餘額（張）'], [period ? '期末餘額（張）' : '今日餘額（張）']]
    : intersection
      ? [['名次'], ['標的'], [unit, 'total'], ['外資' + action], ['投信' + action], ['融資' + finance + '（張）'],
          [selling ? '融資減幅' : '融資增幅'], ['近 5 日符合', 'days']]
      : [['名次'], ['標的'], [unit]];
  columns.push(['收盤價（元）'], ['漲跌幅']);
  for (const [label, sort] of columns) {
    const th = make('th');
    th.scope = 'col';
    if (sort && intersection) {
      const button = make('button', label);
      button.className = 'rank-sort';
      button.id = 'intersection-' + side + '-sort-' + sort;
      button.type = 'button';
      if (sort === 'total' && selectedSort === 'total') {
        th.setAttribute('aria-sort', selling ? 'ascending' : 'descending');
      } else if (sort === 'days' && selectedSort !== 'total') {
        th.setAttribute('aria-sort', selectedSort === 'days-asc' ? 'ascending' : 'descending');
      }
      button.addEventListener('click', () => {
        const nextSort = sort === 'total' ? 'total' : selectedSort === 'days-desc' ? 'days-asc' : 'days-desc';
        if (nextSort === selectedSort) return;
        intersectionSort[side] = nextSort;
        const scrollLeft = scroll.scrollLeft;
        const next = rankBoard(title, rows, unit, marginDirection, amount, side);
        article.replaceWith(next);
        next.querySelector('.table-scroll').scrollLeft = scrollLeft;
        byId(button.id)?.focus({ preventScroll: true });
      });
      th.append(button);
    } else if (sort) {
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
  const rankedRows = intersection ? rows.toSorted((a, b) => {
    const byDays = selectedSort === 'total' ? 0 : (selectedSort === 'days-asc' ? 1 : -1) * (a.matchingDays - b.matchingDays);
    return byDays || (selling ? a.score - b.score : b.score - a.score) || a.code.localeCompare(b.code);
  }) : rows;
  let offset = 0;
  const more = make('button');
  more.className = 'table-toggle rank-more';
  more.type = 'button';

  function appendRows() {
    for (const item of rankedRows.slice(offset, offset + pageSize)) {
      const row = body.insertRow();
      row.insertCell().textContent = ++offset;
      const security = make('span');
      security.className = 'rank-security';
      const name = make('span', item.name);
      name.className = 'rank-security-name';
      const metadata = make('span');
      metadata.className = 'rank-security-meta';
      metadata.append(make('small', item.code));
      if (item.venue) metadata.append(make('small', names[item.venue]));
      if (item.etf) {
        const label = make('small', 'ETF');
        label.className = 'rank-etf-tag';
        metadata.append(label);
      }
      security.append(name, metadata);
      row.insertCell().append(security);
      if (intersection) {
        row.append(amount ? amountCell(item.score) : numberCell(item.score, decimal, true),
          amount ? amountCell(item.foreignAmount) : numberCell(item.foreign / 1000, decimal, true),
          amount ? amountCell(item.trustAmount) : numberCell(item.trust / 1000, decimal, true),
          numberCell(item.marginLots, decimal, true), numberCell(item.marginChange, currency, true, '%'),
          numberCell(item.matchingDays, decimal, false, ' 天'));
      } else if (marginDirection) {
        row.append(numberCell(item.lots, decimal, true), amountCell(item.estimate),
          numberCell(item.previous, decimal), numberCell(item.balance, decimal));
      } else {
        row.append(amount ? amountCell(item.score) : numberCell(item.score, decimal, true));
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
  const intersection = state.category === 'intersection';
  const { report, marginDirection, marginRows, amount, waitingForPrices, buys, sells, omitted } = getRankings();
  byId('rank-unit').hidden = Boolean(marginDirection);
  byId('rank-heading').textContent = names[state.market] + names[state.category] +
    (intersection ? '排行' : marginDirection ? '' : '買賣超');
  const period = state.days !== '1';
  const displayDate = value => value?.replaceAll('-', '/') ?? '—';
  byId('rank-date-label').textContent = period ? '排行區間' : '排行交易日';
  byId('rank-date').textContent = report ? (period ? displayDate(report.start) + ' – ' : '') + displayDate(report.date) : '—';
  const change = marginDirection < 0 ? '減少' : '增加';
  const notes = [intersection ? (period ? '區間累計' : '同日') + '外資、投信與融資餘額變動同向' :
    marginDirection ? (period ? '部位估算＝區間' + change + '股數 × 期末收盤價' : '部位估算＝' + change + '股數 × 當日收盤價') :
    amount ? '淨買賣股數 × 當日收盤價' : '每 1,000 股或受益權單位為 1 張'];
  if (intersection) {
    notes.push(amount ? '外資、投信以億元顯示' : '外資、投信以張數顯示');
    notes.push('點「近 5 日符合」欄名可排序');
    if (state.data && !report) notes.push('等候同一交易日的法人與融資資料');
    if (report && report.recentAvailable < 5) notes.push('近 5 日有 ' + report.recentAvailable + ' 天資料齊全');
    if (omitted) notes.push(omitted + ' 檔缺收盤價，可切換張數查看');
  } else if (period) notes.push('逐日加總，行情採區間最後一個交易日');
  if (report?.available < report?.requested) notes.push('取得 ' + report.available + '／' + report.requested + ' 個交易日資料');
  if ((state.category === 'trust' || intersection) && report?.roundedOtcTrust) notes.push('部分上櫃投信資料採整張數');
  if (waitingForPrices) notes.push('收盤行情待更新，先顯示張數排行');
  byId('rank-note').textContent = notes.join(' · ');
  const ranks = byId('rank-tables');
  ranks.classList.toggle('rank-tables-intersection', intersection);
  if (!state.data) {
    ranks.replaceChildren();
    return;
  }
  const unit = amount ? (period ? '累計估算（億元）' : '估算金額（億元）') : (period ? '累計買賣超（張）' : '淨買賣超（張）');
  const institutionTotal = amount ? '法人合計（億元）' : '法人合計（張）';
  const tables = intersection
    ? [rankBoard('三方交集買超排行', buys, institutionTotal, 0, amount, 'buy'),
        rankBoard('三方交集賣超排行', sells, institutionTotal, 0, amount, 'sell')]
    : marginDirection
    ? [rankBoard(names[state.category] + '排行', marginRows, unit, marginDirection, amount)]
    : [rankBoard('買超排行', buys, unit, 0, amount), rankBoard('賣超排行', sells, unit, 0, amount)];
  ranks.replaceChildren(...tables);
}

for (const key of ['market', 'category', 'unit', 'days']) {
  const buttons = document.querySelectorAll('[data-' + key + ']');
  buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset[key] === state[key])));
  buttons.forEach(button => button.addEventListener('click', () => {
    if (state[key] === button.dataset[key]) return;
    const switchedView = key === 'category' && (state.category === 'intersection' || button.dataset[key] === 'intersection');
    state[key] = button.dataset[key];
    buttons.forEach(choice => choice.setAttribute('aria-pressed', String(choice === button)));
    if (key === 'market' || key === 'days' || switchedView) loadRanks(checkingOnEntry ? 'auto' : 'saved');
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
const selectedVenues = () => state.market === 'all' ? ['listed','otc'] : [state.market];
const onFlowBoard = () => ['foreign','trust'].includes(state.category);
let recovering = false;
let nextRecovery = 0;
let pendingMessage = '';

function missingRankData() {
  const {today,active} = marketUpdateWindow(15);
  if (!active || !onFlowBoard() || !state.data?.coverage) return false;
  return selectedVenues().some(venue => {
    const info = state.data.coverage[venue];
    return info.foreign !== today || info.trust !== today || info.roundedTrust ||
      info.foreignPricesMissing || info.trustPricesMissing;
  });
}

// One page-level request for both categories and both venues. Poll the saved dates
// without re-scraping the exchanges or interrupting a new filter selection.
async function recoverRankings() {
  if (document.hidden || loading || recovering || Date.now() < nextRecovery || !missingRankData()) return;
  recovering = true;
  nextRecovery = Date.now() + checkInterval;
  try {
    const response = await fetchSite('/api/institutions/recover', {
      method:'POST', cache:'no-store', signal:AbortSignal.timeout(18000),
    });
    const result = response.ok ? await response.json() : {};
    if (result.sourceStatus === 'saved') {
      if (!loading && !document.hidden && onFlowBoard()) await loadRanks('readback');
      return;
    }
    if (['waiting','limit'].includes(result.sourceStatus)) return;
    for (const delay of [12000,18000,30000,45000]) {
      await new Promise(resolve => setTimeout(resolve, delay));
      if (document.hidden || !missingRankData()) break;
      if (loading) continue;
      const statusResponse = await fetchSite('/api/institutions/status', {
        cache:'no-store', signal:AbortSignal.timeout(8000),
      });
      if (!statusResponse.ok) continue;
      const {coverage} = await statusResponse.json();
      if (coverage && !loading && onFlowBoard() && !document.hidden &&
          JSON.stringify(coverage) !== JSON.stringify(state.data?.coverage)) await loadRanks('readback');
    }
  } catch {
    // The regular observer still rechecks pending reports. Never repeat an uncertain POST here.
  } finally {
    recovering = false;
  }
}

function pendingInstitutionDate() {
  const {today, active} = marketUpdateWindow(marginDirections[state.category] || state.category === 'intersection' ? 16 : 15);
  return active && getRankings().report?.date !== today ? today : null;
}

function showPendingStatus() {
  const today = pendingInstitutionDate();
  if (state.data && today) {
    pendingMessage = '目前顯示最近已公布的排行。頁面會自動補查。';
    if (onFlowBoard() && state.data.coverage) {
      const venueStatus = selectedVenues().map(venue =>
        names[venue] + (state.data.coverage[venue][state.category] === today ? '已更新' : '待更新'));
      const basis = state.market === 'all' ? '目前顯示兩市最近共同交易日。' : '目前顯示最近已公布的排行。';
      pendingMessage = venueStatus.join('、') + '。' + basis + '頁面會自動補查。';
    }
    status.hidden = false;
    status.textContent = pendingMessage;
  } else if (pendingMessage && status.textContent === pendingMessage) {
    status.hidden = true;
    pendingMessage = '';
  }
}

function checkPendingRankings() {
  void recoverRankings();
  if (document.hidden || loading || !pendingInstitutionDate() || Date.now() - lastAutoCheck < checkInterval) return;
  loadRanks('watch');
}

async function fetchRanks(key, mode, signal) {
  const query = mode === 'saved' || mode === 'readback' ? key : key + '&refresh=' + (mode === 'manual' ? '1' : 'auto');
  const response = await fetchSite('/api/institutions?' + query, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(42000)]),
  });
  if (!response.ok) throw new Error('Rankings unavailable');
  return response.json();
}

async function loadRanks(mode) {
  const manual = mode === 'manual';
  const watching = mode === 'watch' || mode === 'readback';
  const key = 'market=' + state.market + '&days=' + state.days + (state.category === 'intersection' ? '&view=intersection' : '');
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
  if (mode !== 'saved' && mode !== 'readback') lastAutoCheck = Date.now();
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
      else if (mode !== 'readback') void recoverRankings();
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
}, () => pendingInstitutionDate() || missingRankData() ? checkInterval : 900000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkPendingRankings();
});
openRankings();
