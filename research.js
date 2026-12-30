import { watchPageUpdates } from '/live-refresh.js';
import { fetchSite, researchPdfLink } from '/site-api.js?v=20261214-pdf';
import { formatSummaryText } from '/research-text.js?v=20261216-marks';

const buttons = document.querySelectorAll('[data-group]');
const status = document.querySelector('#research-status');
const list = document.querySelector('#report-list');
const more = document.querySelector('#report-more');
const search = document.querySelector('#research-search');
const searchInput = document.querySelector('#research-query');
const clear = document.querySelector('#research-clear');
const refresh = document.querySelector('#research-refresh');
const syncStatus = document.querySelector('#research-sync-status');
const comparison = document.querySelector('#research-comparison');
const comparisonTitle = document.querySelector('#research-comparison-title');
const reportsHistory = document.querySelector('#research-report-history');
const results = document.querySelector('#research-results');
const listMount = document.querySelector('#research-list-mount');
const comparisonMount = document.querySelector('#research-comparison-mount');
const shownNames = new Set();
const reportRows = new Map();
let group = 'domestic';
let searchTerm = '';
let cursor = '';
let loading;
let loadedMore = false;

const decimal = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });
const percentage = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const medianPrice = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 3 });

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function currency(amount) {
  const code = amount?.currency?.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
  if (!code || ['TWD', 'NTD', '元', 'NT$', '$', '新台幣', '新臺幣', '台幣', '臺幣'].includes(code)) return 'TWD';
  if (code === 'US$') return 'USD';
  if (code === 'HK$') return 'HKD';
  return code;
}

const price = amount => amount ? decimal.format(amount.value) + ' ' + (currency(amount) === 'TWD' ? '元' : currency(amount)) : '—';
const expectedMove = (target, reference) => target?.value > 0 && reference?.value > 0 && currency(target) === currency(reference)
  ? Math.round((target.value - reference.value) / reference.value * 10000) / 100 : null;

function previousPrice(target, previous) {
  if (!target || !previous || currency(target) !== currency(previous)) return null;
  const difference = target.value - previous.value;
  const note = element('small');
  note.className = 'report-target-revision';
  const badge = element('span', difference > 0 ? '上修' : difference < 0 ? '下修' : '持平');
  badge.className = difference > 0 ? 'positive' : difference < 0 ? 'negative' : '';
  note.append(element('span', '前次 ' + price(previous)), badge);
  return note;
}

function showMetrics(container, data) {
  const { target, referenceClose } = data ?? {};
  const reference = data?.reference ?? referenceClose;
  const upside = expectedMove(target, reference);
  const fields = [
    ['目標價', price(target)],
    ['參考股價', price(reference)],
    [upside < 0 ? '潛在下跌空間' : '潛在上漲空間', upside === null ? '—' : percentage.format(upside) + '%'],
  ];
  const cards = fields.map(([label, value]) => {
    const card = element('span');
    card.append(element('span', label), element('strong', value));
    return card;
  });
  cards[0].className = 'report-target';
  if (!data?.reference && referenceClose) {
    cards[1].append(element('small', '前一交易日收盤 · ' + referenceClose.date));
  }
  if (upside !== null) {
    cards[2].querySelector('strong').className = upside > 0 ? 'positive' : upside < 0 ? 'negative' : '';
    cards[2].append(element('small', '依參考股價換算'));
  }
  const previous = previousPrice(target, data?.previousTarget);
  if (previous) cards[0].append(previous);
  container.replaceChildren(...cards);
}

function showSummary(container, data, industry) {
  container.replaceChildren();
  if (!Object.hasOwn(data, 'conclusion')) {
    container.append(element('p', '正在更新這份報告的結論。'));
    return;
  }
  const addLine = (label, text) => {
    if (!text) return;
    const line = element('p');
    line.className = 'report-conclusion-line';
    line.append(element('strong', label), element('span', text));
    container.append(line);
  };
  const rating = industry ? null : data.rating;
  addLine('券商評等', rating);
  const conclusion = data.conclusion
    ?.replace(/^\s*投資建議\s*[:：]\s*/, '')
    .replace(/^預期[，,]\s*(?=在)/, '預期');
  addLine('報告結論', formatSummaryText(conclusion));
  if (data.points.length) {
    const points = element('ul');
    points.append(...data.points.map(point => element('li', formatSummaryText(point))));
    container.append(element('strong', '重點依據'));
    container.append(points);
  }
  addLine('關注風險', formatSummaryText(data.risk));
  if (!rating && !conclusion && !data.points.length && !data.risk) {
    container.append(element('p', '這份報告暫無摘要。'));
  }
}

function comparisonHref(term) {
  return '/research?q=' + encodeURIComponent(term) + '#research-comparison';
}

function originalReport(report) {
  const link = element('a', '查看原始報告');
  link.href = researchPdfLink(report.url);
  link.target = '_blank';
  link.rel = 'noopener';
  link.title = report.name;
  return link;
}

function showEstimates(eps, pe, report) {
  const impliedEps = (report.impliedEps ?? []).map(entry => ({...entry, implied:true}));
  const estimates = [...report.eps, ...impliedEps].sort((a, b) => a.year.localeCompare(b.year));
  if (!estimates.length) eps.textContent = '—';
  for (const estimate of estimates) {
    const line = element('span', estimate.year + ' 年 · ' + (estimate.implied ? '約 ' : '') + price(estimate));
    if (estimate.page) line.title = '原文第 ' + estimate.page + ' 頁';
    eps.append(line);
  }
  if (impliedEps.length) eps.append(element('small', '約值＝目標價 ÷ 該年本益比'));
  if (report.pe) {
    if (report.pe.annual) {
      for (const {year, value} of report.pe.annual) {
        pe.append(element('span', year + ' 年 · ' + decimal.format(value) + ' 倍'));
      }
    } else {
      pe.append(element('span', decimal.format(report.pe.low) +
        (report.pe.high === report.pe.low ? '' : '–' + decimal.format(report.pe.high)) + ' 倍'));
    }
    const parts = [report.pe.annual ? '報告列示' : '報告明載'];
    if (report.pe.year) parts.push(report.pe.year + ' 年');
    if (report.pe.page) parts.push('原文第 ' + report.pe.page + ' 頁');
    pe.append(element('small', parts.join(' · ')));
  } else if (report.impliedPe?.length) {
    for (const estimate of report.impliedPe) pe.append(element('span', estimate.year + ' 年 · ' + decimal.format(estimate.value) + ' 倍'));
    pe.append(element('small', '目標價 ÷ 各年預估 EPS'));
  } else pe.textContent = '—';
}

function showBrokerComparison(data, focus = true) {
  if (!data?.rows?.length) {
    comparison.hidden = true;
    return;
  }
  comparisonTitle.textContent = data.name + '（' + data.code + '）券商比較';
  document.querySelector('#research-comparison-scope').textContent = data.cutoff + ' 至 ' + data.today;
  document.querySelector('#research-comparison-median').textContent = data.median === null ? '—' : medianPrice.format(data.median) + ' 元';
  document.querySelector('#research-comparison-count').textContent = data.count + ' 家納入 · 共 ' + data.rows.length + ' 家';
  document.querySelector('#research-comparison-rows').replaceChildren(...data.rows.map(report => {
    const row = element('tr');
    row.setAttribute('role', 'row');
    const broker = element('th', report.broker);
    broker.scope = 'row';
    const source = originalReport(report);
    source.className = 'research-comparison-source';
    const date = element('time', report.date);
    date.dateTime = report.date;
    broker.append(date, source);
    const rating = element('td');
    const recommendation = element('span', report.rating || '—');
    if (report.rating?.startsWith('強力買進')) recommendation.className = 'research-rating research-rating-strong';
    else if (report.rating?.includes('買進')) recommendation.className = 'research-rating research-rating-buy';
    rating.append(recommendation);
    const target = element('td', price(report.target));
    target.className = 'research-comparison-target';
    const previous = previousPrice(report.target, report.previousTarget);
    if (previous) target.append(previous);
    if (report.conflicting) target.append(element('small', '同日報告有差異'));
    const reference = element('td', price(report.reference));
    if (report.referenceClose) reference.append(element('small', '前一交易日收盤 · ' + report.referenceClose.date));
    const upside = expectedMove(report.target, report.reference);
    const move = element('td', upside === null ? '—' : percentage.format(upside) + '%');
    move.className = upside > 0 ? 'positive' : upside < 0 ? 'negative' : '';
    const eps = element('td');
    const pe = element('td');
    showEstimates(eps, pe, report);
    const cells = [rating, target, reference, move, eps, pe];
    for (const [index, name] of ['評等', '目標價', '參考股價', '潛在漲跌幅', '預估 EPS', '本益比'].entries()) {
      cells[index].dataset.label = name;
      cells[index].setAttribute('role', 'cell');
    }
    row.append(broker, ...cells);
    return row;
  }));
  comparison.hidden = false;
  if (focus && location.hash === '#research-comparison') comparisonTitle.focus();
}

function reportRow(report, integrated) {
  const row = element('li');
  const date = element('time', report.date);
  date.dateTime = report.date;
  const details = element('details');
  const title = element('summary', report.name);
  const metrics = report.showValuation ? element('span') : null;
  if (metrics) {
    metrics.className = 'report-metrics';
    showMetrics(metrics, report.metrics);
    title.append(metrics);
  }
  const panel = element('div');
  panel.className = 'report-summary';
  panel.setAttribute('aria-label', '研究報告摘要');
  const content = element('div');
  content.setAttribute('aria-live', 'polite');
  const full = originalReport(report);
  full.className = 'table-toggle report-open';
  const actions = element('div');
  actions.className = 'report-actions';
  actions.append(full);
  if (report.code && !integrated) {
    const sameStock = element('a', '比較同股券商');
    sameStock.className = 'table-toggle';
    sameStock.href = comparisonHref(report.code);
    sameStock.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      setSearch(report.code, {compare:true});
    });
    actions.append(sameStock);
  }
  panel.append(content, actions);
  details.append(title, panel);
  row.append(date, details);
  let requesting = false;
  let hasSummary = false;
  async function refreshSummary() {
    if (!details.open || requesting) return;
    if (!report.summaryUrl) {
      content.textContent = 'PDF 尚待匯入。可先查看原始報告，或按「更新資料」登記優先匯入。';
      return;
    }
    requesting = true;
    if (!content.hasChildNodes()) content.textContent = '正在讀取摘要…';
    try {
      const response = await fetchSite(report.summaryUrl, {cache:'no-store', signal:AbortSignal.timeout(12000)});
      if (response.status === 404) {
        if (!hasSummary) content.textContent = '摘要準備中，可以先查看完整報告。';
        return;
      }
      if (!response.ok) throw new Error('Summary unavailable');
      const data = await response.json();
      if (metrics) showMetrics(metrics, data);
      showSummary(content, data, report.industry);
      hasSummary = true;
    } catch {
      if (!hasSummary) content.textContent = '暫時無法讀取摘要，可以先查看完整報告。';
    } finally {
      requesting = false;
    }
  }
  details.addEventListener('toggle', refreshSummary);
  reportRows.set(report.name, { row, details, report, refreshSummary, integrated });
  return row;
}

async function load(append = false, background = false) {
  if (background && (loading || refresh.disabled)) return;
  loading?.abort();
  const request = new AbortController();
  loading = request;
  if (!append && !background) {
    list.replaceChildren();
    comparison.hidden = true;
    reportsHistory.hidden = true;
    listMount.append(results);
    shownNames.clear();
    reportRows.clear();
    cursor = '';
    loadedMore = false;
  }
  if (!background) {
    more.hidden = true;
    status.textContent = '正在讀取報告…';
  }
  const query = new URLSearchParams({group, live:'1'});
  if (searchTerm) query.set('q', searchTerm);
  if (append && cursor) query.set('cursor', cursor);
  try {
    const response = await fetchSite('/api/research?' + query, {signal:request.signal});
    if (!response.ok) throw new Error('Unavailable');
    const data = await response.json();
    if (request !== loading) return;
    if (!append) {
      showBrokerComparison(data.comparison, !background);
      if (!comparison.hidden) {
        comparisonMount.append(results);
        reportsHistory.hidden = false;
        document.querySelector('#research-report-history-title').textContent = '查看全部 ' + data.total + ' 份報告';
      } else if (background) {
        listMount.append(results);
        reportsHistory.hidden = true;
      }
    }
    if (background) {
      const current = data.reports.map(report => {
        const previous = reportRows.get(report.name);
        if (previous?.integrated === !comparison.hidden && JSON.stringify(previous.report) === JSON.stringify(report)) return previous;
        reportRow(report, !comparison.hidden);
        const next = reportRows.get(report.name);
        next.details.open = previous?.details.open ?? false;
        previous?.row.remove();
        shownNames.add(report.name);
        return next;
      });
      current.forEach(({row}, index) => {
        const existing = list.children[index];
        if (row !== existing) list.insertBefore(row, existing ?? null);
      });
      if (!loadedMore) {
        for (const [name, previous] of reportRows) {
          if (current.includes(previous)) continue;
          previous.row.remove();
          reportRows.delete(name);
          shownNames.delete(name);
        }
      }
      for (const item of reportRows.values()) {
        if (item.details.open) void item.refreshSummary();
      }
    } else {
      for (const report of data.reports) {
        if (shownNames.has(report.name)) continue;
        shownNames.add(report.name);
        list.append(reportRow(report, !comparison.hidden));
      }
      if (append) loadedMore = true;
    }
    if (!background || !loadedMore) cursor = data.cursor;
    const shown = list.children.length;
    if (searchTerm) {
      status.textContent = data.total
        ? `「${searchTerm}」找到 ${data.total} 份報告${shown < data.total ? `，已顯示 ${shown} 份` : ''}`
        : `近半年沒有符合「${searchTerm}」的報告。`;
    } else {
      status.textContent = shown ? `已顯示 ${shown} 份報告`
        : ['domestic','foreign'].includes(group) ? '0 篇報告' : '目前尚無已同步的報告。';
    }
    const pending = [...reportRows.values()].filter(item => !item.report.summaryUrl).length;
    if (pending) status.textContent += `，其中 ${pending} 篇待匯入`;
    more.textContent = '顯示更多';
    more.hidden = !cursor;
  } catch {
    if (request !== loading || background) return;
    status.textContent = '報告清單暫時無法讀取。';
    more.textContent = '重新查詢';
    more.hidden = false;
  } finally {
    if (request === loading) loading = null;
  }
}

function researchImportMessage(result) {
  switch (result?.state) {
    case 'current': return '沒有待匯入的新檔。';
    case 'pending': return `已登記 ${result.count} 篇優先匯入，等候排程接手，無需重複更新。`;
    case 'sent': return `已送出 ${result.count} 篇的匯入檢查，匯入後將優先安排改寫。`;
    case 'checking': return '這批報告已在處理清單中，無需重複更新。';
    default: return '尚未確認匯入請求，系統仍會定時檢查。';
  }
}

async function refreshResearch({automatic = false} = {}) {
  if (refresh.disabled) return;
  refresh.disabled = true;
  if (!automatic) {
    syncStatus.hidden = false;
    syncStatus.textContent = '正在更新券商報告…';
  }
  try {
    const response = await fetchSite('/api/research/sync' + (automatic ? '' : '?refresh=1&request=import'), {
      method:'POST', signal:AbortSignal.timeout(24000),
    });
    if (!response.ok) throw new Error('Sync unavailable');
    const {today, todayCounts, partial, importRequest} = await response.json();
    const labels = {domestic:'國內', foreign:'外資', industry:'產業'};
    const counts = Object.entries(todayCounts).map(([key, count]) => `${labels[key]} ${count} 篇`).join('、');
    syncStatus.hidden = false;
    syncStatus.textContent = `已查詢最新報告 · ${today} 批次 · ${counts}${partial ? '（部分分類暫時無法更新）' : ''}`;
    await load();
    if (!automatic && !partial) {
      syncStatus.textContent += '。' + researchImportMessage(importRequest);
    }
  } catch {
    if (!automatic) syncStatus.textContent = '暫時無法更新，目前顯示上次取得的資料。';
  } finally {
    refresh.disabled = false;
  }
}

function setSearch(term, {compare = false, updateUrl = true} = {}) {
  searchTerm = term;
  searchInput.value = term;
  clear.hidden = !term;
  for (const button of buttons) button.setAttribute('aria-pressed', String(!term && button.dataset.group === group));
  if (updateUrl) {
    const path = compare ? comparisonHref(term) : term ? '/research?q=' + encodeURIComponent(term) : '/research';
    if (path !== location.pathname + location.search + location.hash) history.pushState(null, '', path);
  }
  load();
}

search.addEventListener('submit', event => {
  event.preventDefault();
  setSearch(searchInput.value.trim());
});
clear.addEventListener('click', () => {
  searchInput.value = '';
  setSearch('');
  searchInput.focus();
});
for (const button of buttons) button.addEventListener('click', () => {
  group = button.dataset.group;
  searchInput.value = '';
  setSearch('');
});
more.addEventListener('click', () => load(Boolean(cursor)));
refresh.addEventListener('click', () => refreshResearch());
const searchFromUrl = () => setSearch((new URLSearchParams(location.search).get('q') ?? '').trim().slice(0, 60), {updateUrl:false});
window.addEventListener('popstate', searchFromUrl);
searchFromUrl();
void refreshResearch({automatic:true});
watchPageUpdates(() => load(false, true), 300000);
