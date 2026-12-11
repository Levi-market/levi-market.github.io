import { watchPageUpdates } from '/live-refresh.js';
import { fetchSite } from '/site-api.js';

const find = id => document.getElementById(id);
const locale = new Intl.NumberFormat('zh-TW', {maximumFractionDigits:2});
const marketNames = {listed:'上市', otc:'上櫃'};
const status = find('insiders-status');
const form = find('insiders-search');
const query = find('insiders-query');
const monthControl = find('insiders-month');
const marketControl = find('insiders-market');
const typeControl = find('insiders-transfer-type');
const activityMonth = find('insiders-activity-month');
const matchList = find('insiders-matches');
let universe;
let selected;
let quoteRows;
let request;
let activityRequest;
let watchRequest;
let monthReports = new Map();
let overview;
let overviewRequest;
let overviewPage = 0;
const overviewPageSize = 25;

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function number(value) {
  return Number.isFinite(value) ? locale.format(value) : '—';
}

function percentOf(part, whole) {
  return Number.isFinite(part) && whole > 0 ? number(100 * part / whole) + '%' : '—';
}

function names(value) {
  return value.normalize('NFKC').replaceAll('臺', '台').trim().toLowerCase();
}

function signal(label, value, accent = '') {
  const card = node('div', null, 'insiders-signal' + (accent ? ' ' + accent : ''));
  card.append(node('span', label), node('strong', value));
  return card;
}

async function get(path, signal) {
  const res = await fetchSite(path, {signal:AbortSignal.any([signal, AbortSignal.timeout(18000)])});
  if (!res.ok) throw new Error('Data unavailable');
  return res.json();
}

function balanceTable() {
  const month = selected.months.find(item => item.month === monthControl.value);
  const caption = month.previousMonth
    ? '與 ' + month.previousMonth.replace('-', '/') + ' 相較，僅比對姓名及職稱可唯一對應的申報列。'
    : '目前沒有前一月份可比較的快照。可先對照選任時持股。';
  find('insiders-month-note').textContent = caption;
  find('insiders-balance').replaceChildren(...month.rows.map(([name, role, shares, elected, pledged, change]) => {
    const tr = node('tr');
    const identity = node('th', name);
    identity.scope = 'row';
    identity.append(node('span', role, 'insiders-secondary'));
    tr.append(identity, node('td', number(shares)),
      node('td', (change > 0 ? '+' : '') + number(change), change > 0 ? 'insiders-positive' : change < 0 ? 'insiders-negative' : ''),
      node('td', number(elected)), node('td', number(pledged)));
    return tr;
  }));
}

function quoteWindow(quotes, basis, count) {
  const rows = quotes.closes.filter(([day]) => day <= basis).slice(-count);
  if (rows.length < count || rows.at(-1)[0] !== basis) return null;
  const first = rows[0][0].slice(0, 7);
  const last = basis.slice(0, 7);
  return (quotes.missingMonths ?? []).some(month => month >= first && month <= last) ? null : rows;
}

function filingPrice(quotes, basis) {
  const close = quotes.closes.find(([day]) => day === basis)?.[1];
  if (!close) return null;
  const history = quoteWindow(quotes, basis, 60);
  const high = history ? Math.max(...history.map(([, price]) => price)) : null;
  return {close, high, distance:high ? (high - close) / high * 100 : null};
}

function priceContext(cell, item) {
  if (!selected) {
    cell.append(companyLink(item.code, item.company, item.market, '查看個股', 'insiders-detail-link'));
    return;
  }
  if (!quoteRows) {
    cell.textContent = '讀取行情中';
    return;
  }
  const price = filingPrice(quoteRows, item.date);
  if (!price) {
    cell.textContent = '無當日收盤價';
    return;
  }
  cell.append(node('strong', number(price.close) + ' 元'));
  if (!price.high) {
    cell.append(node('span', '近 60 日行情不足', 'insiders-secondary'));
    return;
  }
  cell.append(node('span', '近 60 交易日收盤高 ' + number(price.high) + ' 元', 'insiders-secondary'));
  cell.append(node('span', '距高點 ' + number(price.distance) + '%', price.distance <= 5 ? 'insiders-near-high' : 'insiders-secondary'));
}

function companyLink(code, name, market, label = name, style = 'insiders-company-link', filingMonth) {
  const link = node('a', label, style);
  const params = new URLSearchParams({code, market});
  if (filingMonth) params.set('month', filingMonth);
  link.href = '/insiders?' + params + '#insiders-observation';
  if (label !== name) link.setAttribute('aria-label', label + ' ' + code + ' ' + name);
  link.addEventListener('click', event => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    history.pushState(null, '', link.href);
    openCompany({code, market, name}, true);
  });
  return link;
}

const marketSale = method => /^(?:集中市場|一般交易|證券商營業處所|櫃檯買賣|盤中交易|盤後交易|鉅額(?:逐筆|配對)?交易|標購|拍賣)(?:\(.*\)|交易|賣出|買賣|轉讓)?$/
  .test(names(method).replace(/\s+/g, ''));

function filingShares(item) {
  const shares = node('td', number(item.shares));
  if (Number.isFinite(item.held) && Number.isFinite(item.heldTrust) && item.held + item.heldTrust > 0) {
    shares.append(node('span', '占申報時持股 ' + percentOf(item.shares, item.held + item.heldTrust), 'insiders-secondary'));
  }
  return shares;
}

function renderWatch(rows, checked, pending, total) {
  const status = !total ? '近 30 天收錄的日報沒有市場賣出申報。' :
    '已比對 ' + number(checked) + ' / ' + number(total) + ' 筆 · 符合 ' + number(rows.length) + ' 筆' +
    (pending ? ' · 正在讀取行情…' : total > checked ? ' · 部分日報缺少當日或完整 60 日行情' : '');
  find('insiders-watch-status').textContent = status;
  find('insiders-watch-scroll').hidden = rows.length === 0;
  find('insiders-watch-rows').replaceChildren(...[...rows].sort((a, b) =>
    b.item.date.localeCompare(a.item.date) || (b.volumeDays ?? -1) - (a.volumeDays ?? -1)).map(({item, price, volume, volumeDays}) => {
    const company = node('td');
    company.append(companyLink(item.code, item.company, item.market),
      node('span', item.code + ' · ' + marketNames[item.market], 'insiders-secondary'));
    const person = node('td', item.name);
    person.append(node('span', item.role, 'insiders-secondary'), node('span', item.method, 'insiders-market-tag'));
    const position = node('td');
    position.append(node('strong', number(price.close) + ' 元'),
      node('span', '距 60 日收盤高點 ' + number(price.distance) + '%', 'insiders-near-high'));
    const activity = node('td', volumeDays === null ? '成交量資料不足' : number(volumeDays) + ' 日');
    if (volumeDays !== null) activity.append(node('span', '近 20 日均量 ' + number(volume) + ' 張', 'insiders-secondary'));
    const cells = [node('td', item.date.replaceAll('-', '/')), company, person, position, filingShares(item), activity];
    const tr = node('tr');
    tr.setAttribute('role', 'row');
    for (const [index, label] of ['日報日期', '公司', '申報人／方式', '日報日收盤', '預定股數', '相當於幾日均量'].entries()) {
      cells[index].dataset.label = label;
      cells[index].setAttribute('role', 'cell');
    }
    tr.append(...cells);
    return tr;
  }));
}

async function loadWatch() {
  if (!universe || (watchRequest && !watchRequest.signal.aborted)) return;
  const controller = new AbortController();
  watchRequest = controller;
  const taipeiToday = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Taipei'}).format(new Date());
  const from = new Date(Date.parse(taipeiToday + 'T00:00:00Z') - 29 * 86400000).toISOString().slice(0, 10);
  const events = universe.transfers.filter(item => item.date >= from && item.date <= taipeiToday && item.shares > 0 && marketSale(item.method));
  const companies = new Map();
  for (const item of events) {
    const key = item.market + '/' + item.code;
    if (!companies.has(key)) companies.set(key, []);
    companies.get(key).push(item);
  }
  const groups = [...companies.values()];
  const rows = [];
  let checked = 0;
  renderWatch(rows, checked, groups.length, events.length);
  for (let offset = 0; offset < groups.length; offset += 4) {
    await Promise.all(groups.slice(offset, offset + 4).map(async filings => {
      const {code, market, date:filingDate} = filings[0];
      const params = new URLSearchParams({code, market, filingDate});
      const quotes = await get('/api/insiders/quotes?' + params, controller.signal).catch(() => null);
      if (!quotes) return;
      for (const item of filings) {
        const price = filingPrice(quotes, item.date);
        if (!price?.high) continue;
        checked++;
        if (price.close < price.high * 0.95) continue;
        const recent = quoteWindow(quotes, item.date, 20);
        const volume = recent?.every(([, , lots]) => Number.isFinite(lots) && lots >= 0)
          ? recent.reduce((sum, [, , lots]) => sum + lots, 0) / recent.length : null;
        rows.push({item, price, volume, volumeDays:volume > 0 ? item.shares / 1000 / volume : null});
      }
    }));
    if (controller.signal.aborted) return;
    renderWatch(rows, checked, groups.length - offset - 4 > 0, events.length);
  }
}

function transferTable() {
  const transfers = selected?.transfers ?? universe?.transfers ?? [];
  const filter = marketControl.value;
  const sector = transfers.filter(item => selected || filter === 'all' || item.market === filter);
  const marketCount = sector.filter(item => marketSale(item.method)).length;
  const type = typeControl.value;
  const filtered = sector.filter(item => type === 'all' || marketSale(item.method) === (type === 'market'));
  find('insiders-transfer-note').textContent = selected
    ? '股價欄採用日報當天的收盤價。轉讓方式和股數依事前申報。'
    : '事前申報列的是預定方式和股數。查看個股可比對當日收盤與事後申報。';
  find('insiders-transfer-summary').replaceChildren(
    signal('市場賣出申報', number(marketCount) + ' 筆', 'insiders-caution'),
    signal('其他轉讓申報', number(sector.length - marketCount) + ' 筆'));
  find('insiders-market-filter').hidden = Boolean(selected);
  find('insiders-no-events').hidden = filtered.length > 0;
  find('insiders-events-scroll').hidden = filtered.length === 0;
  find('insiders-transfers').replaceChildren(...filtered.map(item => {
    const tr = node('tr');
    const company = node('td');
    company.append(selected ? node('span', item.company) : companyLink(item.code, item.company, item.market),
      node('span', item.code + ' · ' + marketNames[item.market], 'insiders-secondary'));
    const person = node('td', item.name);
    person.append(node('span', item.role, 'insiders-secondary'));
    const method = node('td');
    method.append(node('span', item.method, marketSale(item.method) ? 'insiders-market-tag' : 'insiders-transfer-tag'));
    if (item.period) {
      const period = item.period.replace(/(?<!\d)(\d{3})(\d{2})(\d{2})(?!\d)/g,
        (_, year, month, day) => Number(year) + 1911 + '/' + month + '/' + day);
      method.append(node('span', period, 'insiders-secondary'));
    }
    const price = node('td');
    priceContext(price, item);
    const cells = [node('td', item.date.replaceAll('-', '/')), company, person, method, filingShares(item), price];
    for (const [i, label] of ['日報日期', '公司', '申報人', '轉讓方式／期間', '預定股數', '股價位置'].entries()) {
      cells[i].dataset.label = label;
      cells[i].setAttribute('role', 'cell');
    }
    tr.setAttribute('role', 'row');
    tr.append(...cells);
    return tr;
  }));
}

function reportingMonths() {
  const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Taipei', year:'numeric', month:'2-digit'}).format(new Date());
  const [year, month] = today.split('-').map(Number);
  return Array.from({length:6}, (_, index) =>
    new Date(Date.UTC(year, month - 2 - index, 1)).toISOString().slice(0, 7));
}

function activityTotals(rows) {
  const people = new Map();
  let net = 0;
  for (const row of rows) {
    const change = row.buy - row.sell;
    net += change;
    if (row.name === '未公開姓名') continue;
    const key = JSON.stringify([row.name, [...row.roles].sort()]);
    people.set(key, (people.get(key) ?? 0) + change);
  }
  const values = [...people.values()];
  return {net, people, buyers:values.filter(value => value > 0).length, sellers:values.filter(value => value < 0).length};
}

function netShares(net) {
  return net === 0 ? '淨額 0 股' : (net < 0 ? '淨賣 ' : '淨買 ') + number(Math.abs(net)) + ' 股';
}

function overviewLabel(report) {
  if (report?.status === 'verified') {
    if (report.traded) return report.net === 0 ? '有市場買賣・淨額 0' : netShares(report.net);
    if (report.balanceChanged) return '持股餘額有異動';
    return report.version >= 2 ? '未見異動' : '無市場買賣';
  }
  if (report?.status === 'missing') return '目前無申報';
  if (report?.status === 'unavailable') return '暫無法核對';
  return '待收錄';
}

function overviewHasChanges(code, months, reports) {
  return months.some(month => {
    const filing = reports[month]?.[code];
    return filing?.status === 'verified' && (filing.traded || filing.balanceChanged);
  });
}

function sortOverviewCompanies(companies, monthReports, order) {
  return [...companies].sort((a, b) => {
    if (order !== 'code') {
      const first = monthReports[a.code];
      const second = monthReports[b.code];
      const validA = first?.status === 'verified';
      const validB = second?.status === 'verified';
      if (validA !== validB) return validA ? -1 : 1;
      if (validA && first.net !== second.net) return (first.net - second.net) * (order === 'sell' ? 1 : -1);
    }
    return a.code.localeCompare(b.code);
  });
}

function renderOverview() {
  if (!universe || selected) return;
  const months = overview?.comparisonMonths ?? reportingMonths().slice(0, 3);
  const reports = overview?.reports ?? {};
  const market = find('insiders-overview-market').value;
  const order = find('insiders-overview-order').value;
  const sortedMonth = find('insiders-overview-month').value;
  find('insiders-overview-month-label').hidden = order === 'code';
  const marketCompanies = universe.companies.filter(company => market === 'all' || company.market === market);
  const search = names(query.value);
  const companies = sortOverviewCompanies(marketCompanies.filter(company =>
    overviewHasChanges(company.code, months, reports) &&
    names(company.code + ' ' + company.name).includes(search)), reports[sortedMonth] ?? {}, order);
  const pages = Math.max(1, Math.ceil(companies.length / overviewPageSize));
  overviewPage = Math.min(overviewPage, pages - 1);
  const from = overviewPage * overviewPageSize;
  const counts = months.map(month => {
    const matched = marketCompanies.filter(({code}) => reports[month]?.[code]?.status === 'verified').length;
    return month.replace('-', '/') + ' ' + number(matched) + '/' + number(marketCompanies.length) + ' 家';
  });
  find('insiders-overview-coverage').textContent = overview?.failed ? '暫時無法讀取收錄進度。' :
    overview ? '已核對：' + counts.join('・') : '正在讀取收錄進度…';
  find('insiders-overview-head').replaceChildren(...['公司', ...months.map(month => month.replace('-', '/'))].map(label => {
    const cell = node('th', label);
    cell.scope = 'col';
    return cell;
  }));
  find('insiders-overview-rows').replaceChildren(...companies.slice(from, from + overviewPageSize).map(company => {
    const row = node('tr');
    row.setAttribute('role', 'row');
    const name = node('td');
    name.setAttribute('role', 'cell');
    const filingMonth = months.find(month => overviewHasChanges(company.code, [month], reports));
    name.append(companyLink(company.code, company.name, company.market, company.code + ' ' + company.name, undefined, filingMonth),
      node('span', marketNames[company.market], 'insiders-secondary'));
    row.append(name);
    for (const month of months) {
      const report = reports[month]?.[company.code];
      const cell = node('td', overviewLabel(report), report?.net < 0 ? 'insiders-emphasis' : '');
      cell.setAttribute('role', 'cell');
      cell.dataset.label = month.replace('-', '/');
      row.append(cell);
    }
    return row;
  }));
  find('insiders-overview-prev').disabled = overviewPage === 0;
  find('insiders-overview-next').disabled = overviewPage + 1 === pages;
  find('insiders-overview-count').textContent = companies.length ?
    number(from + 1) + '–' + number(Math.min(from + overviewPageSize, companies.length)) + ' / ' + number(companies.length) + ' 家有異動'
    : (overview?.failed ? '異動清單暫時無法讀取' :
      overview ? '已核對資料中沒有符合條件的異動公司' : '正在讀取異動公司…');
}

async function loadOverview() {
  overviewRequest?.abort();
  const control = new AbortController();
  overviewRequest = control;
  const data = await get('/api/insiders/overview', control.signal).catch(() => ({
    comparisonMonths:reportingMonths().slice(0, 3), reports:{}, failed:true,
  }));
  if (overviewRequest !== control) return;
  overview = data;
  const select = find('insiders-overview-month');
  const previous = select.value;
  select.replaceChildren(...data.comparisonMonths.map(month => {
    const option = node('option', month.replace('-', '/'));
    option.value = month;
    return option;
  }));
  select.value = data.comparisonMonths.includes(previous) ? previous :
    (data.comparisonMonths.find(month => Object.values(data.reports[month] ?? {}).some(report => report.status === 'verified')) ?? data.comparisonMonths[0]);
  renderOverview();
}

function monthlyReport(month) {
  if (!monthReports.has(month)) {
    const path = '/api/insiders/activity?code=' + selected.company.code + '&month=' + month;
    monthReports.set(month, get(path, request.signal).catch(() => ({status:'unavailable'})));
  }
  return monthReports.get(month);
}

function renderTrend(months, reports) {
  const totals = months.map(month => {
    const report = reports.get(month);
    return report?.status === 'verified' ? {...activityTotals(report.rows), status:'verified', version:report.version,
      traded:report.rows.some(row => row.buy || row.sell), balanceChanged:report.rows.some(row => row.balanceChange)} : null;
  });
  find('insiders-trend').replaceChildren(...months.map((month, index) => {
    const total = totals[index];
    const state = reports.get(month)?.status;
    const label = total ? overviewLabel(total)
      : state === 'missing' ? '目前無申報' : state === 'unavailable' ? '暫無法核對' : '查詢中';
    const button = node('button', null, 'insiders-trend-month' + (total?.net < 0 ? ' insiders-caution' : ''));
    button.type = 'button';
    button.dataset.month = month;
    button.setAttribute('aria-pressed', String(activityMonth.value === month));
    button.append(node('span', month.replace('-', '/')), node('strong', label));
    if (total) button.append(node('small', '淨賣 ' + total.sellers + ' 位 · 淨買 ' + total.buyers + ' 位'));
    button.addEventListener('click', () => {
      activityMonth.value = month;
      loadActivity();
    });
    return button;
  }));
  const recurring = new Set();
  for (let index = 0; index + 1 < totals.length; index++) {
    if (!totals[index] || !totals[index + 1]) continue;
    for (const [key, net] of totals[index].people) {
      if (net < 0 && totals[index + 1].people.get(key) < 0) recurring.add(JSON.parse(key)[0]);
    }
  }
  const count = totals.filter(Boolean).length;
  const status = count + ' / ' + months.length + ' 個月份已核對';
  find('insiders-trend-status').textContent = recurring.size
    ? status + '・連兩月淨賣（同名同身分）' + [...recurring].slice(0, 5).join('、') +
      (recurring.size > 5 ? '等 ' + recurring.size + ' 位' : '')
    : status;
}

async function loadTrend(control, months) {
  const reports = new Map();
  renderTrend(months, reports);
  const order = [activityMonth.value, ...months.filter(month => month !== activityMonth.value)];
  // Limit parallel requests to the public reporting site.
  for (let index = 0; index < order.length; index += 2) {
    await Promise.all(order.slice(index, index + 2).map(async month => reports.set(month, await monthlyReport(month))));
    if (request !== control || control.signal.aborted) return;
    renderTrend(months, reports);
  }
}

function monthlyPriceSignal(quotes, month) {
  let comparisons = 0;
  let near = 0;
  for (const [day, close] of quotes.closes) {
    if (day.slice(0, 7) !== month) continue;
    const price = filingPrice(quotes, day);
    if (!price?.high) continue;
    comparisons++;
    if (close >= price.high * 0.95) near++;
  }
  if (!comparisons) return;
  const card = signal('當月收盤接近 60 日高點', near + ' / ' + comparisons + ' 日');
  card.append(node('span', '距高點 5% 內，以可比對交易日計'));
  return card;
}

async function loadActivity() {
  activityRequest?.abort();
  const controller = new AbortController();
  activityRequest = controller;
  const message = find('insiders-activity-status');
  const summary = find('insiders-activity-summary');
  const table = find('insiders-activity-scroll');
  const rows = find('insiders-activity');
  message.textContent = '正在核對公開資訊觀測站的事後申報…';
  summary.replaceChildren();
  table.hidden = true;
  const month = activityMonth.value;
  for (const button of find('insiders-trend').children) {
    button.setAttribute('aria-pressed', String(button.dataset.month === month));
  }
  const quotes = get('/api/insiders/quotes?code=' + selected.company.code + '&market=' + selected.company.market +
    '&month=' + month, controller.signal).catch(() => ({closes:[]}));
  const report = await monthlyReport(month);
  if (activityRequest !== controller || controller.signal.aborted) return;
  const priceLabels = [];
  quotes.then(history => {
    if (activityRequest !== controller || controller.signal.aborted) return;
    const price = monthlyPriceSignal(history, month);
    if (price) summary.append(price);
    const monthlyCloses = history.closes.filter(([day]) => day.slice(0, 7) === month).map(([, close]) => close);
    const low = Math.min(...monthlyCloses);
    const high = Math.max(...monthlyCloses);
    const range = !monthlyCloses.length ? '當月行情暫缺' : '當月收盤 ' + number(low) +
      (high === low ? '' : '–' + number(high)) + ' 元';
    for (const label of priceLabels) label.textContent = range;
  });
  if (report.status === 'unavailable') {
    message.textContent = '目前無法核對此月份的事後申報。你可用下方連結查閱原表。';
    return;
  }
  if (report.status === 'missing') {
    message.textContent = '公開資訊觀測站尚無此公司這個月份的事後申報。';
    return;
  }
  if (!report.rows.length) {
    message.textContent = report.version >= 2 ? '該月已核對的申報未見持股或市場買賣異動。'
      : '該月已核對的事後申報沒有市場買賣股數。';
    return;
  }
  const totals = activityTotals(report.rows);
  summary.replaceChildren(
    signal('當月市場買賣淨額', netShares(totals.net), totals.net < 0 ? 'insiders-caution' : ''),
    signal('具名申報人', '淨賣 ' + totals.sellers + ' 位 · 淨買 ' + totals.buyers + ' 位'));
  message.textContent = '';
  rows.replaceChildren(...report.rows.map(item => {
    const row = node('tr');
    const person = node('th', item.name);
    person.scope = 'row';
    person.append(node('span', item.roles.join('、'), 'insiders-secondary'));
    const ratio = node('td', item.sell ? percentOf(item.sell, item.prior) : '—');
    if (item.sell && item.prior > 0) ratio.append(node('span', '上月持股 ' + number(item.prior) + ' 股', 'insiders-secondary'));
    const delta = Number.isFinite(item.balanceChange) ? (item.balanceChange > 0 ? '+' : '') + number(item.balanceChange) : '—';
    const sale = node('td', number(item.sell), item.sell ? 'insiders-emphasis' : '');
    if (item.sell) {
      const price = node('span', '讀取當月行情…', 'insiders-sale-context');
      priceLabels.push(price);
      sale.append(price);
    }
    row.append(person, node('td', item.kind), node('td', number(item.buy)), sale, ratio, node('td', delta));
    return row;
  }));
  table.hidden = false;
}

function showOverview() {
  request?.abort();
  activityRequest?.abort();
  selected = null;
  quoteRows = null;
  find('insiders-holdings').hidden = true;
  find('insiders-observation').hidden = true;
  find('insiders-watch').hidden = false;
  find('insiders-overview').hidden = false;
  find('insiders-reset').hidden = true;
  matchList.hidden = true;
  query.value = '';
  if (universe) {
    status.textContent = Object.entries(universe.coverage).map(([market, data]) =>
      marketNames[market] + '持股 ' + (data.month?.replace('-', '/') ?? '待同步') + '・轉讓日報 ' +
      (data.transferDate?.replaceAll('-', '/') ?? '待同步')).join(' ｜ ');
  }
  transferTable();
  renderOverview();
  loadWatch();
}

async function openCompany(company, focus = false, preservePeriods = false) {
  request?.abort();
  activityRequest?.abort();
  const control = new AbortController();
  request = control;
  status.textContent = '查詢 ' + company.code + ' ' + company.name + '…';
  matchList.hidden = true;
  query.value = company.code + ' ' + company.name;
  const params = '?code=' + company.code + '&market=' + company.market;
  try {
    const details = await get('/api/insiders' + params, control.signal);
    if (request !== control) return;
    const priorBalance = preservePeriods ? monthControl.value : '';
    const priorActivity = preservePeriods ? activityMonth.value : '';
    selected = details;
    monthReports = new Map();
    quoteRows = details.transfers.length ? null : [];
    find('insiders-activity-title').textContent = details.company.code + ' ' + details.company.name + ' · 內部人異動事後申報';
    monthControl.replaceChildren(...details.months.map(({month}) => {
      const option = node('option', month.replace('-', '/'));
      option.value = month;
      return option;
    }));
    if (details.months.some(({month}) => month === priorBalance)) monthControl.value = priorBalance;
    const reporting = reportingMonths();
    activityMonth.replaceChildren(...reporting.map(month => {
      const option = node('option', month.replace('-', '/'));
      option.value = month;
      return option;
    }));
    const fromLink = new URL(location.href).searchParams.get('month');
    if (reporting.includes(priorActivity)) activityMonth.value = priorActivity;
    else if (reporting.includes(fromLink)) activityMonth.value = fromLink;
    else if (reporting.includes(details.months[0].month)) activityMonth.value = details.months[0].month;
    find('insiders-holdings').hidden = false;
    find('insiders-observation').hidden = false;
    find('insiders-watch').hidden = true;
    watchRequest?.abort();
    find('insiders-overview').hidden = true;
    find('insiders-reset').hidden = false;
    status.textContent = '';
    balanceTable();
    transferTable();
    loadTrend(control, reporting.slice(0, 4));
    loadActivity();
    if (focus) find('insiders-activity-title').focus();
    if (details.transfers.length) {
      const quotes = await get('/api/insiders/quotes' + params, control.signal).catch(() => ({closes:[]}));
      if (request !== control) return;
      quoteRows = quotes;
      transferTable();
    }
  } catch {
    if (request === control) status.textContent = '暫時找不到這間公司的申報資料。';
  }
}

async function reload(background = false) {
  if (find('insiders-refresh').disabled) return;
  const retry = selected?.company;
  const preserveOverview = background && Boolean(universe) && !retry;
  request?.abort();
  watchRequest?.abort();
  const control = new AbortController();
  request = control;
  find('insiders-refresh').disabled = true;
  status.textContent = '正在載入申報資料…';
  loadOverview();
  try {
    const data = await get('/api/insiders', control.signal);
    if (request !== control) return;
    universe = data;
    find('insiders-options').replaceChildren(...data.companies.map(company => {
      const option = node('option');
      option.value = company.code + ' ' + company.name;
      return option;
    }));
    if (retry) await openCompany(retry, false, background);
    else if (companyFromUrl()) await openCompany(companyFromUrl(), location.hash === '#insiders-observation');
    else if (preserveOverview) {
      transferTable();
      renderOverview();
      loadWatch();
      status.textContent = '';
    }
    else showOverview();
  } catch {
    if (request === control) status.textContent = '暫時無法載入申報資料，請稍後重試。';
  } finally {
    find('insiders-refresh').disabled = false;
  }
}

function companyFromUrl() {
  const params = new URL(location.href).searchParams;
  return universe?.companies.find(company => company.code === params.get('code') &&
    (!params.has('market') || company.market === params.get('market')));
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (!universe) return;
  const value = names(query.value);
  const matches = universe.companies.filter(company =>
    names(company.code + ' ' + company.name) === value || company.code === value || names(company.name).includes(value));
  if (matches.length === 1) {
    const [company] = matches;
    history.pushState(null, '', '/insiders?code=' + company.code + '&market=' + company.market + '#insiders-observation');
    openCompany(company, true);
    return;
  }
  status.textContent = matches.length ? '請選擇公司' : '找不到符合的上市櫃公司。';
  matchList.hidden = matches.length === 0;
  matchList.replaceChildren(...matches.slice(0, 30).map(company =>
    companyLink(company.code, company.name, company.market, company.code + ' ' + company.name)));
});
monthControl.addEventListener('change', balanceTable);
marketControl.addEventListener('change', transferTable);
typeControl.addEventListener('change', transferTable);
for (const id of ['insiders-overview-market', 'insiders-overview-order', 'insiders-overview-month']) {
  find(id).addEventListener('change', () => {
    overviewPage = 0;
    renderOverview();
  });
}
query.addEventListener('input', () => {
  overviewPage = 0;
  renderOverview();
});
for (const [id, direction] of [['insiders-overview-prev', -1], ['insiders-overview-next', 1]]) {
  find(id).addEventListener('click', () => {
    overviewPage += direction;
    renderOverview();
  });
}
activityMonth.addEventListener('change', loadActivity);
find('insiders-reset').addEventListener('click', () => {
  history.pushState(null, '', '/insiders');
  showOverview();
  query.focus();
});
window.addEventListener('popstate', () => {
  const company = companyFromUrl();
  if (company) openCompany(company);
  else showOverview();
});
find('insiders-refresh').addEventListener('click', () => reload());
reload();
watchPageUpdates(() => reload(true), 900000);
