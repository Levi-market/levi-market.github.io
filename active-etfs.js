import { watchPageUpdates } from '/live-refresh.js';
import { fetchSite } from '/site-api.js';

import { compareActiveEtfs, latestComparableEtfDate } from '/active-etfs-calculations.js';

import { bindTradingDateRange } from '/trading-date-range.js';

const byId = id => document.getElementById(id);
const periodButtons = document.querySelectorAll('[data-etf-period]');
const fundPicker = byId('etf-fund');
const search = byId('etf-search');
const stockInput = byId('etf-stock');
const refresh = byId('etf-refresh');
const lookup = byId('etf-lookup');
const ranking = byId('etf-rank-title');
const status = byId('etf-status');
const showCorrection = byId('etf-show-correction');
const pageSize = 20;
const quoteNumber = new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const smallAmount = new Intl.NumberFormat('zh-TW', { maximumSignificantDigits: 2 });
const navNumber = new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const number = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 3 });
const signalLabels = new Map([[1, '可能主動加碼'], [-1, '可能主動減碼'], [0, '未見明顯偏離'], [null, '缺受益權單位'], ['incomplete', '區間資料不足']]);
const directionButtons = document.querySelectorAll('[data-etf-direction]');
let data;
let comparison;
let selectedStock = '';
let periodDays = 1;
let customRange = null;
let sessionDates = [];
let latestDate;
let direction = 1;
let rankSort = 'lots';
let limit = pageSize;
let loaded = false;
const quotesByDate = new Map();
let quoteTimer;
let premiumData;
let premiumSort = -1;
let premiumStatus = '';
const rangeSlider = bindTradingDateRange(byId('custom-range'), range => {
  customRange = range;
  limit = pageSize;
  renderPeriod();
});

function make(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function signClass(change) {
  return change > 0 ? 'positive' : change < 0 ? 'negative' : '';
}

function signedLots(shares) {
  const display = number.format(Math.abs(shares) / 1000);
  return (shares > 0 ? '+' : shares < 0 ? '−' : '') + display;
}

function estimatedAmount(shares, close) {
  return Number.isFinite(close) && close > 0 ? shares * close : null;
}

function signedAmount(amount, format = quoteNumber) {
  return amount === null ? '—' : (amount > 0 ? '+' : amount < 0 ? '−' : '') + format.format(Math.abs(amount));
}

function stockName(code) {
  return data.names[code] ?? code;
}

function identify(code, name, className) {
  const button = make('button', undefined, className);
  button.type = 'button';
  button.append(make('span', code, 'etf-code'), document.createTextNode(name));
  return button;
}

function buttonStock(code) {
  const button = identify(code, stockName(code), 'etf-stock-link');
  button.addEventListener('click', () => showStock(code));
  return button;
}

function buttonFund(code, change) {
  const button = identify(code, data.funds[code][0], 'etf-fund-link');
  button.addEventListener('click', () => {
    fundPicker.value = code;
    if (change) direction = Math.sign(change);
    limit = pageSize;
    renderRanking();
    ranking.focus();
    ranking.scrollIntoView({ block: 'start' });
  });
  return button;
}

function valueCell(row, value, className) {
  const cell = make('td', typeof value === 'string' ? value : undefined, className);
  if (typeof value !== 'string') cell.append(value);
  row.append(cell);
  return cell;
}

function identityCell(row, value) {
  const cell = make('th');
  cell.scope = 'row';
  cell.append(value);
  row.append(cell);
}

function signalMarker(signal) {
  return make('span', signalLabels.get(signal), 'etf-signal ' + signClass(signal));
}

function streakText(move) {
  if (!move.streak) return '—';
  const { count, atLeast, direction } = move.streak;
  return '連續' + (direction > 0 ? '加碼 ' : '減碼 ') + (atLeast ? '≥' : '') + count + ' 日';
}

function netStreakText(streak) {
  if (!streak) return '—';
  return (streak.direction > 0 ? '淨加碼 ' : '淨減碼 ') + (streak.atLeast ? '≥' : '') + streak.count + ' 日';
}

function directionCell(row, delta) {
  const badge = make('span', delta > 0 ? '加碼' : '減碼', 'etf-direction');
  valueCell(row, badge, 'etf-direction-col ' + signClass(delta));
}

function moveCells(row, move, includeDays = false) {
  valueCell(row, signedLots(move.delta), 'etf-move ' + signClass(move.delta));
  valueCell(row, streakText(move), 'etf-streak');
  if (includeDays) valueCell(row, comparison.funds[move.fund].days + '／' + comparison.dayCount, 'etf-streak');
  if (showCorrection.checked) valueCell(row, signalMarker(move.signal));
}

function quoteCells(row, code) {
  row.dataset.quoteStock = code;
  valueCell(row, '—', 'etf-close');
  valueCell(row, '—', 'etf-price-change');
  paintQuoteCells(row, quotesByDate.get(comparison.end)?.rows);
}

function paintQuoteCells(row, values) {
  const [close, change] = values?.[row.dataset.quoteStock] ?? [];
  const amount = estimatedAmount(Number(row.dataset.etfShares), close);
  const displayAmount = amount === null ? null : amount / 100_000_000;
  const format = displayAmount && Math.abs(displayAmount) < 0.01 ? smallAmount : quoteNumber;
  const estimateCell = row.querySelector('.etf-estimate');
  estimateCell.textContent = signedAmount(displayAmount, format);
  estimateCell.className = 'etf-estimate ' + signClass(amount);
  row.querySelector('.etf-close').textContent = Number.isFinite(close) ? quoteNumber.format(close) : '—';
  const percent = row.querySelector('.etf-price-change');
  percent.textContent = Number.isFinite(change) ? (change > 0 ? '+' : '') + quoteNumber.format(change) + '%' : '—';
  percent.className = 'etf-price-change ' + signClass(change);
}

function queueQuotes(date) {
  clearTimeout(quoteTimer);
  if (quotesByDate.get(date)?.complete) return;
  quoteTimer = setTimeout(async () => {
    try {
      const response = await fetchSite('/api/stock-quotes?date=' + date, { signal: AbortSignal.timeout(11000) });
      if (!response.ok) return;
      const quotes = await response.json();
      if (quotes.date !== date) return;
      quotesByDate.set(date, quotes);
      if (comparison.end === date) {
        if (rankSort === 'amount') {
          const focusedSort = document.activeElement?.dataset.etfSort;
          renderRanking();
          if (focusedSort) byId('etf-rank-head').querySelector('[data-etf-sort="' + focusedSort + '"]').focus();
        } else {
          byId('etf-rank-rows').querySelectorAll('[data-quote-stock]').forEach(row => paintQuoteCells(row, quotes.rows));
        }
      }
    } catch {
      // Keep the selected date's price cells empty when its report is unavailable.
    }
  }, 180);
}

function emptyRow(message, columns) {
  const row = make('tr');
  valueCell(row, message, 'no-history').colSpan = columns;
  return row;
}

function renderPremiums() {
  if (!premiumData) return;
  const {rows, tradeDate} = premiumData;
  const available = rows.filter(row => Number.isFinite(row.premium)).length;
  byId('etf-premium-meta').textContent = premiumStatus || (tradeDate ? '最近收盤 ' + tradeDate.replaceAll('-', '/') + ' · ' : '') +
    available + '／' + rows.length + ' 檔有折溢價';
  byId('etf-premium-sort-heading').setAttribute('aria-sort', premiumSort < 0 ? 'descending' : 'ascending');
  const sorted = [...rows].sort((a, b) => {
    const hasA = Number.isFinite(a.premium);
    const hasB = Number.isFinite(b.premium);
    return Number(hasB) - Number(hasA) || (hasA && hasB ? (a.premium - b.premium) * premiumSort : 0) || a.code.localeCompare(b.code);
  });
  byId('etf-premium-rows').replaceChildren(...sorted.map(fund => {
    const row = make('tr');
    const name = make('span');
    name.append(make('span', fund.code, 'etf-code'), document.createTextNode(fund.name));
    identityCell(row, name);
    valueCell(row, fund.market);
    valueCell(row, fund.date?.replaceAll('-', '/') ?? '—');
    valueCell(row, Number.isFinite(fund.close) ? quoteNumber.format(fund.close) : '—');
    valueCell(row, Number.isFinite(fund.nav) ? navNumber.format(fund.nav) : '—');
    if (Number.isFinite(fund.premium)) {
      const rate = Math.round(fund.premium * 100) / 100;
      valueCell(row, signedAmount(rate) + '%', 'etf-premium-value ' + signClass(rate));
    } else {
      const cell = valueCell(row, Number.isFinite(fund.close) ? '待同日淨值' : '待行情', 'etf-premium-pending');
      if (fund.lastComplete) {
        const {date, premium} = fund.lastComplete;
        cell.append(make('small', date.slice(5).replace('-', '/') + ' ' + signedAmount(Math.round(premium * 100) / 100) + '%', 'etf-premium-previous'));
      }
    }
    return row;
  }));
}

async function loadPremiums(mode) {
  if (mode !== '0') {
    premiumStatus = '正在查詢最新收盤價與淨值…';
    byId('etf-premium-meta').textContent = premiumStatus;
  }
  try {
    const response = await fetchSite('/api/active-etf-premiums?refresh=' + mode, {
      cache:'no-store', signal:AbortSignal.timeout(mode === '0' ? 10000 : 35000),
    });
    if (!response.ok) throw new Error('ETF premium data unavailable');
    premiumData = await response.json();
    premiumStatus = premiumData.refreshUnavailable
      ? (premiumData.checkedAt ? '暫時無法更新折溢價，顯示上次取得的資料。' : '暫時無法查詢折溢價。')
      : '';
    renderPremiums();
  } catch {
    premiumStatus = premiumData ? '暫時無法更新折溢價，顯示上次取得的資料。' : '暫時無法查詢折溢價。';
    byId('etf-premium-meta').textContent = premiumStatus;
    if (!premiumData) byId('etf-premium-rows').replaceChildren(emptyRow('折溢價資料暫未取得。', 6));
  }
}

function renderRanking() {
  const fund = comparison.funds[fundPicker.value];
  const entries = fund ? fund.moves : Object.values(comparison.stocks);
  const quotes = quotesByDate.get(comparison.end)?.rows;
  const sortValue = entry => rankSort === 'lots' ? entry.delta : estimatedAmount(entry.delta, quotes?.[entry.stock]?.[0]);
  const rows = entries.filter(item => Math.sign(item.delta) === direction)
    .sort((a, b) => direction * ((sortValue(b) ?? 0) - (sortValue(a) ?? 0)) || a.stock.localeCompare(b.stock));
  const headings = fund
    ? ['名次', '個股', comparison.dayCount > 1 ? '淨加減碼（張）' : '加減碼（張）', comparison.dayCount > 1 ? '期末連續天數' : '連續天數']
    : ['名次', '個股', '淨加減碼（張）', '合計連續天數', '加碼（張）', '減碼（張）', '異動 ETF'];
  headings.splice(3, 0, '估算金額（億元）');
  if (fund && showCorrection.checked) headings.push('申贖校正（參考）');
  headings.push('收盤價（元）', '漲跌幅', '加減碼');
  const head = make('tr');
  headings.forEach((label, index) => {
    const cell = make('th');
    const sort = index === 2 ? 'lots' : index === 3 ? 'amount' : null;
    if (sort) {
      const button = make('button', label, 'etf-sort');
      button.type = 'button';
      button.dataset.etfSort = sort;
      if (rankSort === sort) cell.setAttribute('aria-sort', direction > 0 ? 'descending' : 'ascending');
      button.addEventListener('click', () => {
        if (rankSort === sort) return;
        rankSort = sort;
        limit = pageSize;
        renderRanking();
        byId('etf-rank-head').querySelector('[data-etf-sort="' + sort + '"]').focus();
      });
      cell.append(button);
    } else {
      cell.textContent = label;
    }
    if (index === 0) cell.className = 'etf-rank-number';
    if (index === headings.length - 1) cell.className = 'etf-direction-col';
    cell.scope = 'col';
    head.append(cell);
  });
  byId('etf-rank-head').replaceChildren(head);
  ranking.textContent = fund ? fund.code + ' ' + fund.name : '台股加減碼排行';
  byId('etf-rank-meta').textContent = fund
    ? '區間內 ' + fund.days + '／' + comparison.dayCount + ' 日可比較。點選個股可反查 ETF。'
    : '合計連續天數依每日可比 ETF 的持股淨增減計算。點選個股可查看逐日明細。';
  const priceDate = comparison.end.replaceAll('-', '/');
  byId('etf-rank-meta').textContent += ' 估算金額＝淨增減股數 × ' + priceDate + ' 收盤價。缺收盤價的標的排在金額排行末尾。';
  const rendered = rows.slice(0, limit).map((entry, index) => {
    const row = make('tr');
    row.dataset.etfShares = entry.delta;
    valueCell(row, String(index + 1), 'etf-rank-number');
    identityCell(row, buttonStock(entry.stock));
    valueCell(row, signedLots(entry.delta), 'etf-move ' + signClass(entry.delta));
    valueCell(row, '—', 'etf-estimate');
    if (fund) {
      valueCell(row, streakText(entry), 'etf-streak');
      if (showCorrection.checked) valueCell(row, signalMarker(entry.signal));
    } else {
      const streak = entry.streak;
      valueCell(row, netStreakText(streak), 'etf-streak etf-net-streak ' + signClass(streak?.direction));
      valueCell(row, signedLots(entry.added), signClass(entry.added));
      valueCell(row, signedLots(entry.reduced), signClass(entry.reduced));
      valueCell(row, entry.moves.length + ' 檔');
    }
    quoteCells(row, entry.stock);
    directionCell(row, entry.delta);
    return row;
  });
  const empty = fund && !fund.comparable ? '這檔 ETF 在所選區間缺少可比較的台股持股資料。' : '所選範圍沒有符合方向的持股變動。';
  byId('etf-rank-rows').replaceChildren(...(rendered.length ? rendered : [emptyRow(empty, headings.length)]));
  byId('etf-more').hidden = rows.length <= limit;
  byId('etf-more').textContent = '顯示更多（目前 ' + Math.min(rows.length, limit) + '／' + rows.length + ' 檔）';
  directionButtons.forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.etfDirection) === direction)));
}

function renderStock() {
  lookup.hidden = !selectedStock;
  if (!selectedStock) return;
  const multiDay = comparison.dayCount > 1;
  byId('etf-lookup-change').textContent = multiDay ? '淨加減碼（張）' : '加減碼（張）';
  byId('etf-lookup-streak').textContent = multiDay ? '期末連續天數' : '連續天數';
  byId('etf-lookup-coverage').hidden = !multiDay;
  byId('etf-lookup-correction').hidden = !showCorrection.checked;
  const moves = [...(comparison.stocks[selectedStock]?.moves ?? [])]
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.fund.localeCompare(b.fund));
  const added = moves.filter(move => move.delta > 0).length;
  const rows = moves.map(move => {
    const row = make('tr');
    identityCell(row, buttonFund(move.fund, move.delta));
    moveCells(row, move, multiDay);
    directionCell(row, move.delta);
    return row;
  });
  byId('etf-lookup-title').textContent = selectedStock + ' ' + stockName(selectedStock) + '｜個股反查';
  byId('etf-lookup-meta').textContent = periodCaption() + ' · ' + added + ' 檔加碼、' + (moves.length - added) + ' 檔減碼';
  const group = comparison.stocks[selectedStock];
  const breakdown = byId('etf-streak-breakdown');
  breakdown.hidden = !group?.streak;
  breakdown.open = false;
  byId('etf-streak-title').textContent = 'ETF 合計 ' + netStreakText(group?.streak) + ' · 逐日明細';
  const daily = (group?.streakDays ?? []).map(({ date, net, changes }) => {
    const row = make('li');
    const detail = changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .map(({ fund, delta }) => fund + ' ' + signedLots(delta));
    row.append(make('strong', date.replaceAll('-', '/') + '　合計 ' + signedLots(net) + ' 張'));
    row.append(make('span', detail.join(' · ')));
    return row;
  });
  byId('etf-streak-days').replaceChildren(...daily);
  const columns = 4 + Number(multiDay) + Number(showCorrection.checked);
  byId('etf-lookup-rows').replaceChildren(...(rows.length ? rows : [emptyRow('所選區間的可比較 ETF 中，未查到這檔股票的持股淨增減。', columns)]));
}

function showStock(stock) {
  selectedStock = stock;
  stockInput.value = stock;
  renderStock();
  byId('etf-lookup-title').focus();
  lookup.scrollIntoView({ block: 'start' });
}

function coverageLabel(fund) {
  if (fund.comparable) {
    if (!fund.holdings) return '公開組合未見台股';
    const days = fund.days + '／' + comparison.dayCount + ' 日';
    if (fund.days < comparison.dayCount) return days + '可比較';
    return days + (fund.hasUnits ? '可比較，含申贖校正' : '可比較');
  }
  if (fund.latest) return '缺同來源的相鄰交易日持股';
  return '未取得可比較的台股持股';
}

function renderCoverage() {
  const funds = Object.values(comparison.funds);
  const covered = funds.filter(fund => fund.comparable && fund.holdings);
  const complete = covered.filter(fund => fund.days === comparison.dayCount).length;
  const rows = funds.map(fund => {
    const row = make('tr');
    identityCell(row, buttonFund(fund.code));
    valueCell(row, fund.market);
    valueCell(row, fund.latest?.replaceAll('-', '/') ?? '—');
    valueCell(row, coverageLabel(fund));
    return row;
  });
  const coverage = '可比較 ' + covered.length + '／' + funds.length + ' 檔';
  byId('etf-coverage-count').textContent = coverage;
  byId('etf-coverage-rows').replaceChildren(...rows);
  const fullCoverage = comparison.dayCount > 1 ? '（' + complete + ' 檔涵蓋整段）' : '';
  status.textContent = periodCaption() + ' · ' + comparison.dayCount + ' 個交易日 · ' + coverage + fullCoverage;
  if (covered.length < funds.length) status.textContent += '。排行僅計入可比較的 ETF。';
  if (!customRange && comparison.end !== sessionDates.at(-1)) {
    status.textContent += ' ' + sessionDates.at(-1).replaceAll('-', '/') + ' 的持股資料尚不足以比較。';
  }
  if (data.archiveAvailable === false) status.textContent += ' 暫時無法連線查核，仍顯示已取得的持股資料。';
}

function periodCaption() {
  const { start, end } = comparison;
  return start === end ? start.replaceAll('-', '/') : start.replaceAll('-', '/') + ' – ' + end.replaceAll('-', '/');
}

function renderPeriod() {
  const latestIndex = sessionDates.indexOf(latestDate);
  const presetStart = sessionDates[Math.max(0, latestIndex - periodDays + 1)];
  customRange = rangeSlider.paint(sessionDates, customRange);
  const period = customRange ?? { start: presetStart, end: latestDate };
  comparison = compareActiveEtfs(data, period.start, period.end);
  queueQuotes(comparison.end);
  renderCoverage();
  renderRanking();
  renderStock();
}

function option(value, title) {
  const element = make('option', title);
  element.value = value;
  return element;
}

function setData(next) {
  const oldFund = fundPicker.value;
  const nextDates = next.days.slice(1);
  if (!nextDates.length) throw new Error('沒有可選的交易日');
  const funds = Object.entries(next.funds).filter(([code]) => code.includes('A') && !code.includes('D'));
  data = {
    ...next,
    funds: Object.fromEntries(funds),
    reports: Object.fromEntries(funds.map(([code]) => [code, next.reports[code] ?? []])),
  };
  sessionDates = nextDates;
  latestDate = latestComparableEtfDate(data);
  fundPicker.replaceChildren(option('', '全部主動式 ETF'), ...funds.map(([code, [name]]) => option(code, code + ' ' + name)));
  fundPicker.value = Object.hasOwn(data.funds, oldFund) ? oldFund : '';
  byId('etf-stocks').replaceChildren(...Object.entries(data.names).map(([code, name]) => option(code, name)));
  if (selectedStock && !Object.hasOwn(data.names, selectedStock)) selectedStock = '';
  fundPicker.disabled = false;
  periodButtons.forEach(button => { button.disabled = false; });
  renderPeriod();
}

async function load(mode) {
  if (mode !== '0') status.textContent = '正在查詢公開持股資料…';
  try {
    const response = await fetchSite('/api/active-etfs?refresh=' + mode, {signal:AbortSignal.timeout(mode === '0' ? 10000 : 35000)});
    if (!response.ok) throw new Error('資料無法取得');
    const next = await response.json();
    const firstLoad = !loaded;
    setData(next);
    loaded = true;
    const code = new URLSearchParams(location.search).get('stock');
    if (firstLoad && !selectedStock && Object.hasOwn(data.names, code)) showStock(code);
  } catch {
    status.textContent = loaded ? '本次更新失敗，目前仍顯示上次取得的資料。' : '暫時無法載入 ETF 持股資料，請使用「更新資料」重試。';
    if (!loaded) byId('etf-rank-rows').replaceChildren(emptyRow('暫無排行榜資料。', 1));
  }
}

async function loadPage(force = false) {
  if (refresh.disabled) return;
  refresh.disabled = true;
  refresh.setAttribute('aria-busy', 'true');
  try {
    if (!force && !loaded) await Promise.all([load('0'), loadPremiums('0')]);
    const mode = force ? '1' : 'auto';
    await Promise.all([load(mode), loadPremiums(mode)]);
  } finally {
    refresh.disabled = false;
    refresh.removeAttribute('aria-busy');
  }
}

search.addEventListener('submit', event => {
  event.preventDefault();
  if (!data) return;
  const query = stockInput.value.trim().normalize('NFKC').replaceAll('臺', '台');
  const match = query.match(/^(\d{4})(?:\s|$)/)?.[1];
  const normalizedName = name => name.normalize('NFKC').replaceAll('臺', '台');
  const names = Object.entries(data.names).filter(([, name]) => normalizedName(name).includes(query));
  const code = match && Object.hasOwn(data.names, match) ? match
    : names.find(([, name]) => normalizedName(name) === query)?.[0] ?? (names.length === 1 ? names[0][0] : '');
  if (code) {
    showStock(code);
    return;
  }
  selectedStock = '';
  renderStock();
  renderCoverage();
  status.textContent += names.length > 1 ? ' 找到多個名稱相近的標的，請輸入完整股票名稱或代號。' : ' 歷史持股中找不到這個標的，請確認股票代號或名稱。';
});
byId('etf-close-lookup').addEventListener('click', () => {
  selectedStock = '';
  renderStock();
  stockInput.focus();
});
periodButtons.forEach(button => button.addEventListener('click', () => {
  if (button.dataset.etfPeriod === 'custom') {
    customRange = { start: comparison.start, end: comparison.end };
  } else {
    customRange = null;
    periodDays = Number(button.dataset.etfPeriod);
  }
  limit = pageSize;
  periodButtons.forEach(choice => choice.setAttribute('aria-pressed', String(choice === button)));
  renderPeriod();
}));
fundPicker.addEventListener('change', () => {
  limit = pageSize;
  renderRanking();
});
directionButtons.forEach(button => button.addEventListener('click', () => {
  if (!comparison) return;
  direction = Number(button.dataset.etfDirection);
  limit = pageSize;
  renderRanking();
}));
byId('etf-more').addEventListener('click', () => {
  limit += pageSize;
  renderRanking();
});
showCorrection.addEventListener('change', () => {
  if (!comparison) return;
  renderRanking();
  renderStock();
});
byId('etf-premium-sort').addEventListener('click', () => {
  premiumSort *= -1;
  renderPremiums();
});
refresh.addEventListener('click', () => loadPage(true));
window.addEventListener('pageshow', event => {
  if (event.persisted) loadPage();
});
loadPage();
watchPageUpdates(loadPage, 600000);
