import { watchPageUpdates } from '/live-refresh.js';
import { fetchSite } from '/site-api.js';

const $ = id => document.getElementById(id);
const levels = ['400', '600', '800', '1,000'];
const marketNames = { listed: '上市', otc: '上櫃' };
const decimal = new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const stockParam = new URL(location.href).searchParams.get('stock');
const state = { data: null, market: 'all', includeEtf: true, divergenceMode: 'three', code: /^\d{4}$/.test(stockParam) ? stockParam : null };

const dateText = date => date?.replaceAll('-', '/') ?? '—';
const normalize = value => value.normalize('NFKC').trim().toLowerCase();
const isEtf = code => /^00(?:\d{2,4}|\d{3}[A-Z])$/.test(code);
const percent = (value, signed = false) => {
  if (!Number.isFinite(value)) return '—';
  const amount = decimal.format(value);
  return (signed && value > 0 && amount !== '0.00' ? '+' : '') + amount + '%';
};
const weekNumber = date => Math.floor((Date.parse(date) / 86400000 + 3) / 7);

function element(tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function signedCell(value) {
  const node = element('td', percent(value, true));
  if (Number.isFinite(value) && value !== 0) node.className = value > 0 ? 'positive' : 'negative';
  return node;
}

function weeklyPriceChange(code, closeChange, { weeks, adjustedWeeks }) {
  if (Number.isFinite(closeChange)) {
    return { value: closeChange, adjusted: false };
  }
  const previous = weeks.at(-2)?.date;
  const current = weeks.at(-1)?.date;
  const dates = adjustedWeeks?.dates;
  const factor = adjustedWeeks?.returns?.[code]?.at(-1);
  if (previous && weekNumber(current) - weekNumber(previous) === 1 &&
      dates?.at(-2) === previous && dates.at(-1) === current && Number.isFinite(factor) && factor > 0) {
    return { value: Math.round((factor - 1) * 10000) / 100, adjusted: true };
  }
  return { value: null, adjusted: false };
}

function weeklyPriceLabel({ value, adjusted }) {
  return (adjusted ? '還原週漲跌 ' : '週漲跌 ') + (value === null ? '暫缺' : percent(value, true));
}

function chooseStock(code, focus = true) {
  state.code = code;
  const url = new URL(location.href);
  if (code) url.searchParams.set('stock', code);
  else url.searchParams.delete('stock');
  history.replaceState(null, '', url);
  renderStock();
  if (focus) {
    const target = code ? $('stock-title') : $('stock-query');
    target.focus();
  }
}

function stockButton(code, name) {
  const button = element('button', name);
  button.className = 'holding-stock-button';
  button.type = 'button';
  button.append(element('small', code));
  button.addEventListener('click', () => chooseStock(code));
  return button;
}

function calculateScreen(period, threshold) {
  const { weeks, stocks } = state.data;
  const window = weeks.slice(-(period + 1));
  const end = window.at(-1);
  if (window.length !== period + 1 ||
      window.some((week, index) => index && weekNumber(week.date) - weekNumber(window[index - 1].date) !== 1)) {
    return { end: end?.date, start: null, groups: levels.map(() => []) };
  }
  const groups = levels.map(() => []);
  for (const [code, [name, market, change]] of Object.entries(stocks)) {
    if (state.market !== 'all' && state.market !== market) continue;
    if (!state.includeEtf && isEtf(code)) continue;
    const ratios = window.map(week => week.ratios[code]);
    if (ratios.some(item => !item)) continue;
    groups.forEach((group, level) => {
      const path = ratios.map(item => item[level]);
      if (!(path[0] > 0) || path.some((value, index) => index && value <= path[index - 1])) return;
      const growth = (path.at(-1) / path[0] - 1) * 100;
      if (growth > threshold + 1e-9) group.push({ code, name, growth, change });
    });
  }
  groups.forEach(group => group.sort((a, b) => b.growth - a.growth || a.code.localeCompare(b.code)));
  return { end: end.date, start: window[0].date, groups };
}

function renderGroup(label, entries) {
  const card = element('article');
  card.className = 'panel holding-group';
  const heading = element('h3', label + ' 張以上');
  heading.append(element('span', entries.length + ' 檔'));
  card.append(heading);
  if (!entries.length) {
    const empty = element('p', '這個級距暫無符合個股');
    empty.className = 'holding-empty';
    card.append(empty);
    return card;
  }
  const scroll = element('div');
  scroll.className = 'table-scroll';
  const table = element('table');
  table.className = 'holding-table';
  const headers = table.createTHead().insertRow();
  for (const label of ['個股', '籌碼增幅', '當週漲跌']) {
    const cell = element('th', label);
    cell.scope = 'col';
    headers.append(cell);
  }
  const body = table.createTBody();
  const more = element('button', '顯示全部 ' + entries.length + ' 檔');
  more.className = 'table-toggle holding-more';
  more.type = 'button';
  more.hidden = entries.length <= 6;
  more.setAttribute('aria-expanded', 'false');
  function paintRows(expanded) {
    body.replaceChildren();
    for (const item of entries.slice(0, expanded ? entries.length : 6)) {
      const row = body.insertRow();
      row.insertCell().append(stockButton(item.code, item.name));
      const price = weeklyPriceChange(item.code, item.change, state.data);
      const priceCell = signedCell(price.value);
      if (price.value === null) priceCell.textContent = '暫缺';
      if (price.adjusted) priceCell.append('（還原）');
      row.append(signedCell(item.growth), priceCell);
    }
  }
  more.addEventListener('click', () => {
    const expanded = more.getAttribute('aria-expanded') === 'false';
    more.setAttribute('aria-expanded', String(expanded));
    more.textContent = expanded ? '收合名單' : '顯示全部 ' + entries.length + ' 檔';
    paintRows(expanded);
  });
  paintRows(false);
  scroll.append(table);
  card.append(scroll, more);
  return card;
}

function renderScreen(key, period, threshold) {
  const { start, end, groups } = calculateScreen(period, threshold);
  const details = !start ? '目前缺少連續週報' :
    (period === 1 ? '比較前一週' : '每週上升，合計比較三週前') + ' · ' + dateText(start) + ' 至 ' + dateText(end);
  $(key + '-period').textContent = details;
  $(key + '-groups').replaceChildren(...groups.map((entries, index) => renderGroup(levels[index], entries)));

  const remainingGroups = groups.slice(1).map(group => new Set(group.map(item => item.code)));
  const matches = groups[0].filter(item => remainingGroups.every(set => set.has(item.code)));
  const overlap = $(key + '-overlap');
  overlap.hidden = false;
  const heading = element('h3', '四級距皆入榜');
  const list = element('ul');
  for (const match of matches) {
    const row = element('li');
    const price = weeklyPriceChange(match.code, match.change, state.data);
    row.append(stockButton(match.code, match.name), element('span', weeklyPriceLabel(price)));
    list.append(row);
  }
  overlap.replaceChildren(heading, matches.length ? list : element('span', '本期無符合個股'));
}

function renderDivergenceGroup(level, entries) {
  const card = element('article');
  card.className = 'panel holding-group';
  const heading = element('h3', level + ' 張以上');
  heading.append(element('span', entries.length + ' 檔'));
  card.append(heading);
  if (!entries.length) {
    const empty = element('p', '這個級距暫無符合個股');
    empty.className = 'holding-empty';
    card.append(empty);
    return card;
  }

  const list = element('ul');
  list.className = 'holding-divergence-list';
  for (const item of entries) {
    const row = element('li');
    row.className = 'holding-divergence-item';
    const metrics = element('dl');
    metrics.className = 'holding-divergence-metrics';
    const values = [
      ['四週持股比率', item.ratios.map(value => percent(value)).join(' → ')],
      ['持股增加', '+' + decimal.format(item.gain) + ' 個百分點', 'positive'],
      ['均量倍數', Number.isFinite(item.multiple) ? decimal.format(item.multiple) + ' 倍' : '—'],
      ['三週累計漲跌', percent(item.loss, true), item.loss < 0 ? 'negative' : item.loss > 0 ? 'positive' : ''],
      ['最新一週漲跌', percent(item.latest, true), 'negative'],
      ['近 20 日日均成交額', decimal.format(item.amount / 10000) + ' 萬元'],
    ];
    for (const [label, text, color] of values) {
      const metric = element('div');
      const value = element('dd', text);
      if (color) value.className = color;
      if (label === '四週持股比率') metric.className = 'holding-divergence-ratios';
      if (label === '均量倍數' && isHighVolume(item)) {
        const badge = element('span', '放量');
        badge.className = 'holding-volume-badge';
        value.append(badge);
      }
      metric.append(element('dt', label), value);
      metrics.append(metric);
    }
    row.append(stockButton(item.code, item.name), metrics);
    list.append(row);
  }
  card.append(list);
  return card;
}

const isHighVolume = item => Number.isFinite(item.multiple) && item.multiple >= 1.5 - 1e-10;
const ranking = { view: 'combined', hits: 0, volume: false, combined: 'hits', groups: 'volume' };

function aggregateStocks(groups) {
  const stocks = new Map();
  for (const [index, entries] of groups.entries()) {
    for (const entry of entries) {
      if (!stocks.has(entry.code)) {
        const { code, name, loss, latest, multiple, amount } = entry;
        stocks.set(code, { code, name, loss, latest, multiple, amount, tiers: levels.map(() => null), hits: 0 });
      }
      const stock = stocks.get(entry.code);
      stock.tiers[index] = entry;
      stock.hits++;
    }
  }
  return [...stocks.values()];
}

function renderStockBreakdown(item, dates) {
  const panel = element('div');
  panel.className = 'divergence-breakdown';
  const table = element('table');
  table.setAttribute('aria-label', item.name + '入榜級距四週持股比率');
  const head = table.createTHead().insertRow();
  for (const label of ['持股比率', ...dates.map(date => dateText(date).slice(5))]) {
    const th = element('th', label);
    th.scope = 'col';
    head.append(th);
  }
  const body = table.createTBody();
  item.tiers.forEach((tier, index) => {
    if (!tier) return;
    const row = body.insertRow();
    const label = element('th', levels[index] + ' 張↑');
    label.scope = 'row';
    row.append(label);
    for (const ratio of tier.ratios) row.insertCell().textContent = percent(ratio);
  });
  const metrics = element('dl');
  for (const [label, value] of [
    ['三週累計漲跌', percent(item.loss, true)], ['最新一週漲跌', percent(item.latest, true)],
    ['近 20 日日均成交額', decimal.format(item.amount / 10000) + ' 萬元'],
  ]) {
    const metric = element('div');
    metric.append(element('dt', label), element('dd', value));
    metrics.append(metric);
  }
  const more = element('button', '查看個股持股歷史');
  more.type = 'button';
  more.className = 'holding-stock-button';
  more.addEventListener('click', () => chooseStock(item.code));
  panel.append(table, metrics, more);
  return panel;
}

function renderCombined(stocks, dates, singleWeek) {
  const panel = element('div');
  panel.className = 'panel divergence-ranking';
  const head = element('div');
  head.className = 'divergence-columns divergence-head';
  const period = singleWeek ? '單週漲跌' : '三週漲跌';
  for (const label of ['個股', ...levels.map(level => level + ' 張↑'), period, '均量倍數', '日均額（億）']) {
    head.append(element('span', label));
  }
  panel.append(head);
  for (const item of stocks) {
    const row = element('details');
    const summary = element('summary');
    summary.className = 'divergence-columns';
    const title = element('span');
    title.className = 'divergence-name';
    title.append(element('strong', item.name), element('small', item.code));
    summary.append(title);
    item.tiers.forEach((tier, index) => {
      const gain = element('span');
      gain.className = 'divergence-gain' + (tier ? ' positive' : '');
      gain.append(element('small', levels[index] + ' 張↑'), tier ? '+' + decimal.format(tier.gain) : '—');
      summary.append(gain);
    });
    const price = element('span', percent(singleWeek ? item.latest : item.loss, true));
    price.className = 'negative';
    const volume = element('span', Number.isFinite(item.multiple) ? decimal.format(item.multiple) + ' 倍' : '—');
    if (isHighVolume(item)) volume.className = 'divergence-high';
    const amount = element('span', decimal.format(item.amount / 1e8));
    summary.append(price, volume, amount);
    summary.setAttribute('aria-label', [
      item.name, item.code, '符合 ' + item.hits + ' 個級距',
      ...item.tiers.map((tier, i) => tier && levels[i] + ' 張以上增加 ' + decimal.format(tier.gain) + ' 個百分點'),
      period + price.textContent, (isHighVolume(item) ? '放量 ' : '均量倍數 ') + volume.textContent, '日均成交額 ' + amount.textContent + ' 億元',
    ].filter(Boolean).join('，'));
    row.append(summary);
    row.addEventListener('toggle', () => {
      if (row.open && row.childElementCount === 1) row.append(renderStockBreakdown(item, dates));
    });
    panel.append(row);
  }
  return panel;
}

function showRankings(groups, dates, singleWeek) {
  const stocks = aggregateStocks(groups);
  const counts = [stocks.length, 0, 0, 0, 0];
  for (const stock of stocks) counts[stock.hits]++;
  for (const button of document.querySelectorAll('[data-hits]')) {
    const count = Number(button.dataset.hits);
    button.querySelector('strong').textContent = counts[count];
    button.setAttribute('aria-pressed', String(count === ranking.hits && (count !== 0 || !ranking.volume)));
  }
  const volume = $('divergence-volume');
  volume.querySelector('strong').textContent = stocks.filter(isHighVolume).length;
  volume.setAttribute('aria-pressed', String(ranking.volume));
  const combined = ranking.view === 'combined';
  const sort = $('divergence-sort');
  for (const option of sort.options) {
    option.hidden = combined ? option.value === 'holding' : ['hits', 'thousand'].includes(option.value);
  }
  sort.value = ranking[ranking.view];
  const selected = stocks.filter(stock => (!ranking.hits || stock.hits === ranking.hits) &&
    (!ranking.volume || isHighVolume(stock)));
  const status = $('divergence-status');
  if (!selected.length) {
    status.textContent = stocks.length ? '此組合沒有符合的股票，請切換級距或取消放量篩選。' : '本期沒有符合條件的股票。';
    return;
  }
  const results = $('divergence-results');
  const price = stock => singleWeek ? stock.latest : stock.loss;
  const thousand = stock => stock.tiers[3]?.gain ?? 0;
  const score = {
    hits: stock => stock.hits,
    thousand,
    volume: stock => Number.isFinite(stock.multiple) ? stock.multiple : -1,
    price: stock => -price(stock),
    amount: stock => stock.amount,
    holding: stock => stock.gain,
  }[sort.value];
  const compare = (a, b) => score(b) - score(a) ||
    (combined ? b.hits - a.hits || thousand(b) - thousand(a) : b.gain - a.gain) ||
    price(a) - price(b) || a.code.localeCompare(b.code);
  status.textContent = '共 ' + selected.length + ' 檔' + (combined
    ? ' · 三週持股增加以百分點計，「—」代表該級距未入榜。點選個股展開明細。'
    : '（不重複計算）');
  results.hidden = false;
  if (combined) {
    results.className = '';
    results.append(renderCombined(selected.sort(compare), dates, singleWeek));
  } else {
    results.className = 'holding-groups holding-divergence-groups';
    const codes = new Set(selected.map(stock => stock.code));
    results.append(...groups.map((entries, index) =>
      renderDivergenceGroup(levels[index], entries.filter(item => codes.has(item.code)).sort(compare))));
  }
}

function renderDivergence() {
  const singleWeek = state.divergenceMode === 'one';
  $('divergence-rule').textContent = singleWeek
    ? '最新一週下跌至少 5%。均量倍數比較當週與前 20 個交易日的日均量。'
    : '連三週下跌且累計至少 5%。均量倍數比較近 20 日與再往前 60 個交易日的日均量。';
  if (!state.data) return;
  const { weeks, stocks, adjustedWeeks, volumes } = state.data;
  const window = weeks.slice(-4);
  const dates = window.map(week => week.date);
  const consecutive = dates.length === 4 &&
    dates.every((date, index) => !index || weekNumber(date) - weekNumber(dates[index - 1]) === 1);
  const ready = consecutive && dates.every((date, index) => date === adjustedWeeks?.dates?.[index]);
  $('divergence-period').textContent = consecutive
    ? dateText(dates[0]) + ' 至 ' + dateText(dates.at(-1)) + ' · 還原週漲跌' : '目前缺少連續週報';

  const results = $('divergence-results');
  results.replaceChildren();
  results.hidden = true;
  const unavailable = !ready || volumes?.date !== dates.at(-1);
  $('divergence-tools').hidden = unavailable;
  $('divergence-filters').hidden = unavailable;
  const status = $('divergence-status');
  status.hidden = false;
  if (!ready) {
    status.textContent = consecutive ? '本期還原週漲跌尚未取得' : '需有四期連續集保週報才能篩選';
    return;
  }
  if (volumes?.date !== dates.at(-1)) {
    status.textContent = '本期成交均量資料尚未補齊';
    return;
  }

  const includeEtf = $('divergence-etf').checked;
  const groups = levels.map(() => []);
  for (const [code, [name, market]] of Object.entries(stocks)) {
    if (state.market !== 'all' && state.market !== market) continue;
    if (!includeEtf && isEtf(code)) continue;
    const factors = adjustedWeeks.returns[code];
    if (!Number.isFinite(factors?.[2])) continue;
    const latest = (factors[2] - 1) * 100;
    const loss = factors.every(Number.isFinite) ? (factors.reduce((product, value) => product * value, 1) - 1) * 100 : null;
    if (singleWeek ? latest > -5 + 1e-9 :
        loss === null || loss > -5 + 1e-9 || !factors.every(value => value < 1 - 1e-12)) continue;
    const [amount, threeVolume, oneVolume] = volumes.rows[code] ?? [];
    const multiple = singleWeek ? oneVolume : threeVolume;
    if (!(amount >= 10_000_000)) continue;
    groups.forEach((entries, level) => {
      const ratios = window.map(week => week.ratios[code]?.[level]);
      if (!ratios.every(Number.isFinite) || ratios[3] <= ratios[2] || (ratios[1] <= ratios[0] && ratios[2] <= ratios[1])) return;
      const gain = ratios.at(-1) - ratios[0];
      if (gain >= .5 - 1e-9) entries.push({ code, name, ratios, gain, loss, latest, multiple, amount });
    });
  }
  showRankings(groups, dates, singleWeek);
}

function compareHoldingRatio(week, previous, code, index) {
  const value = week?.ratios[code]?.[index];
  const prior = previous?.ratios[code]?.[index];
  if (!Number.isFinite(value) || !Number.isFinite(prior) ||
      weekNumber(week.date) - weekNumber(previous.date) !== 1) {
    return { value, description: '較前週 —' };
  }
  const diff = Math.round((value - prior) * 1e5) / 1e5;
  if (diff === 0) return { value, description: '較前週持平' };
  const amount = Math.abs(diff);
  const size = amount < .01 ? '不到 0.01' : decimal.format(amount);
  return {
    value,
    direction: diff > 0 ? 'up' : 'down',
    marker: diff > 0 ? '▲' : '▼',
    description: '較前週' + (diff > 0 ? '增加 ' : '減少 ') + size + ' 個百分點',
  };
}

function renderStock() {
  const { weeks, stocks } = state.data;
  const code = state.code;
  const stock = stocks[code];
  $('stock-detail').hidden = !stock;
  if (!stock) return;
  const [name, market, change] = stock;
  const reports = weeks.filter(week => week.ratios[code]);
  const current = reports.at(-1);
  const previous = reports.at(-2);
  $('stock-title').textContent = name + ' ' + code;
  const price = current?.date === weeks.at(-1)?.date
    ? weeklyPriceChange(code, change, state.data)
    : { value: null, adjusted: false };
  $('stock-caption').textContent = marketNames[market] + ' · ' + (current
    ? dateText(current.date) + ' · ' + weeklyPriceLabel(price) : '尚無集保持股資料');
  $('stock-ratios').replaceChildren(...levels.map((label, index) => {
    const { value, direction, marker, description } = compareHoldingRatio(current, previous, code, index);
    const card = element('div');
    if (direction) card.dataset.change = direction;
    const delta = element('span', marker ? marker + ' ' + description : description);
    delta.className = 'holding-ratio-delta';
    card.append(element('span', label + ' 張以上持股'), element('strong', percent(value)), delta);
    return card;
  }));
  const body = $('stock-history');
  body.replaceChildren();
  for (let index = weeks.length - 1; index >= 0; index--) {
    const week = weeks[index];
    const row = body.insertRow();
    const heading = element('th', dateText(week.date));
    heading.scope = 'row';
    row.append(heading);
    levels.forEach((_, level) => {
      const { value, direction, marker, description } = compareHoldingRatio(week, weeks[index - 1], code, level);
      const cell = row.insertCell();
      const ratio = percent(value);
      if (direction) {
        const badge = element('span', ratio + ' ' + marker);
        badge.className = 'holding-ratio-badge';
        badge.dataset.change = direction;
        cell.setAttribute('aria-label', ratio + '，' + description);
        cell.append(badge);
      } else {
        cell.textContent = ratio;
      }
    });
  }
}

function renderScreens() {
  renderDivergence();
  renderScreen('three', 3, 5);
  renderScreen('one', 1, 4);
}

function status(text) {
  $('holdings-status').textContent = text;
  $('holdings-status').hidden = !text;
}

const marketButtons = document.querySelectorAll('[data-scope]');
for (const button of marketButtons) {
  button.addEventListener('click', () => {
    state.market = button.dataset.scope;
    marketButtons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    if (state.data) renderScreens();
  });
}

const etfButton = $('holdings-etf');
etfButton.addEventListener('click', () => {
  state.includeEtf = !state.includeEtf;
  etfButton.querySelector('span').textContent = state.includeEtf ? '含 ETF' : '不含 ETF';
  etfButton.setAttribute('aria-pressed', String(state.includeEtf));
  if (state.data) renderScreens();
});

$('divergence-help').addEventListener('click', event => {
  const rules = $('divergence-rules');
  rules.hidden = !rules.hidden;
  event.currentTarget.setAttribute('aria-expanded', String(!rules.hidden));
});
$('divergence-sort').addEventListener('change', event => {
  ranking[ranking.view] = event.target.value;
  renderDivergence();
});
$('divergence-etf').addEventListener('change', renderDivergence);
for (const button of document.querySelectorAll('[data-hits]')) {
  button.addEventListener('click', () => {
    const count = Number(button.dataset.hits);
    ranking.hits = count === ranking.hits ? 0 : count;
    if (!count) ranking.volume = false;
    renderDivergence();
  });
}
$('divergence-volume').addEventListener('click', () => {
  ranking.volume = !ranking.volume;
  renderDivergence();
});
const rankings = document.querySelectorAll('[data-ranking]');
for (const button of rankings) {
  button.addEventListener('click', () => {
    ranking.view = button.dataset.ranking;
    rankings.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    renderDivergence();
  });
}
const divergenceModes = document.querySelectorAll('[data-divergence-mode]');
for (const button of divergenceModes) {
  button.addEventListener('click', () => {
    state.divergenceMode = button.dataset.divergenceMode;
    divergenceModes.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    renderDivergence();
  });
}
renderDivergence();

$('stock-search').addEventListener('submit', event => {
  event.preventDefault();
  if (!state.data) return;
  const query = normalize($('stock-query').value);
  const codeFromSuggestion = query.match(/^(\d{4})(?:\s|$)/)?.[1];
  const { stocks } = state.data;
  const input = $('stock-query');
  const exactName = Object.keys(stocks).find(code => normalize(stocks[code][0]) === query);
  const partial = Object.keys(stocks).filter(code => query && normalize(stocks[code][0]).includes(query));
  const code = stocks[codeFromSuggestion] ? codeFromSuggestion : exactName ?? (partial.length === 1 ? partial[0] : null);
  if (!code) {
    input.setCustomValidity(partial.length > 1 ? '有多筆相符個股，請選擇代號或輸入完整名稱。' : '找不到這檔個股，請確認代號或名稱。');
    input.reportValidity();
    return;
  }
  input.value = code + ' ' + stocks[code][0];
  chooseStock(code);
});
$('stock-query').addEventListener('input', event => event.target.setCustomValidity(''));
$('close-stock').addEventListener('click', () => chooseStock(null));

async function loadHoldings(mode) {
  if (!state.data) status('正在載入每週集保資料');
  try {
    const response = await fetchSite('/api/holdings?refresh=' + mode, { signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error('無法載入集保資料');
    const data = await response.json();
    if (!data.weeks?.length) throw new Error('集保週報尚未取得');
    const incomingDate = data.weeks.at(-1).date;
    const currentDate = state.data?.weeks.at(-1).date;
    if (currentDate && incomingDate === currentDate) {
      data.adjustedWeeks ??= state.data.adjustedWeeks;
      data.volumes ??= state.data.volumes;
    }
    if (currentDate && (incomingDate < currentDate || JSON.stringify(data) === JSON.stringify(state.data))) {
      status(state.code && !state.data.stocks[state.code] ? '找不到網址指定的個股。' : '');
      return;
    }
    state.data = data;
    $('holdings-date').textContent = dateText(data.weeks.at(-1).date);
    $('stock-options').replaceChildren(...Object.entries(data.stocks).map(([code, [name]]) => {
      const option = element('option');
      option.value = code + ' ' + name;
      return option;
    }));
    renderScreens();
    renderStock();
    status(state.code && !data.stocks[state.code] ? '找不到網址指定的個股。' : '');
  } catch {
    status(state.data ? '集保資料暫時無法更新，目前顯示最近取得的資料。' : '集保資料暫時無法載入，請重新整理頁面。');
  }
}

let opening = false;
async function openHoldings() {
  if (opening) return;
  opening = true;
  try {
    if (!state.data) await loadHoldings('0');
    await loadHoldings('auto');
  } finally {
    opening = false;
  }
}

window.addEventListener('pageshow', event => {
  if (event.persisted) openHoldings();
});
openHoldings();
watchPageUpdates(openHoldings, 900000);
