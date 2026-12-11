import { watchPageUpdates } from '/live-refresh.js';
import { fetchSite } from '/site-api.js';

const byId = id => document.getElementById(id);
const query = byId('conference-query');
const sort = byId('conference-sort');
const date = byId('conference-date');
const clearDate = byId('conference-clear-date');
const periodButtons = document.querySelectorAll('[data-conference-period]');
const refresh = byId('conference-refresh');
const checked = byId('conference-checked');
const status = byId('conference-status');
const list = byId('conference-list');
const more = byId('conference-more');
const dayLabel = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' });
const markets = { listed: '上市', otc: '上櫃' };
const pageSize = 24;
const onlineKinds = ['register', 'join'];
const linkOrder = ['register', 'join', 'slides', 'replay', 'info'];
const pastLinkOrder = ['slides', 'replay', 'info', 'register', 'join'];
const updatedTime = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const queryTime = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const state = { data: null, period: 'upcoming', market: 'all', query: '', order: 'nearest', date: '', limit: pageSize };
const normalize = text => text.normalize('NFKC').replaceAll('臺', '台').toLowerCase().trim();
const formatDate = date => date.replaceAll('-', '/');
const displayDay = date => dayLabel.format(new Date(date + 'T12:00:00+08:00'));
const downloadUrl = 'https://mopsov.twse.com.tw/server-java/FileDownLoad';

function make(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function directLink(label, link) {
  try {
    const url = new URL(link);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    const anchor = make('a', label);
    anchor.href = url.href;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    return anchor;
  } catch {
    return null;
  }
}

function createMaterial(link) {
  if (!link.file) return directLink(link.label, link.url);
  if (link.url !== downloadUrl || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}\.(?:pdf|pptx?)$/i.test(link.file)) return null;
  const form = make('form');
  form.method = 'post';
  form.action = downloadUrl;
  form.target = '_blank';
  form.rel = 'noopener noreferrer';
  for (const [name, value] of Object.entries({ step: '9', filePath: '/home/html/nas/STR/', fileName: link.file, functionName: 't100sb02_1' })) {
    const field = make('input');
    field.type = 'hidden';
    field.name = name;
    field.value = value;
    form.append(field);
  }
  const button = make('button', link.label);
  button.type = 'submit';
  form.append(button);
  return form;
}

function conferenceRow(event) {
  const article = make('article', '', 'conference-event');
  const clock = make('div', event.time || event.slot?.[0] || '未公布', 'conference-clock');
  if (!event.time && event.slot) clock.append(make('span', '至 ' + event.slot[1], 'conference-range'));
  const company = make('div');
  const identity = make('div', '', 'conference-company');
  identity.append(make('h3', event.name), make('span', event.code, 'conference-code'), make('span', markets[event.market], 'conference-market conference-market-' + event.market));
  if (event.cancelled) identity.append(make('span', '已取消', 'conference-market conference-cancelled'));
  company.append(identity);
  if (event.date !== event.end) company.append(make('span', '至 ' + formatDate(event.end), 'conference-range'));
  const detail = make('div', '', 'conference-detail');
  const cleanDisplay = text => text?.replace(/https?:\/\/[^\s<>"「」。，；、）)]+/gi, '').trim();
  detail.append(make('p', cleanDisplay(event.venue) || '地點尚未公布', 'conference-venue'));
  if (event.summary) detail.append(make('p', cleanDisplay(event.summary), 'conference-summary'));
  const links = make('div', '', 'conference-links');
  const past = event.end < state.data.today;
  const order = past ? pastLinkOrder : linkOrder;
  const resources = [...event.links].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  let hasSlides = false;
  for (const resource of resources) {
    const link = createMaterial(resource);
    if (!link) continue;
    if (resource.kind === 'slides') hasSlides = true;
    link.classList.add('conference-resource', 'conference-resource-' + resource.kind);
    links.append(link);
  }
  const source = directLink('查閱公告', event.source);
  if (source) {
    source.className = 'conference-source';
    links.append(source);
  }
  detail.append(links);
  if (past && !event.cancelled && !hasSlides) {
    detail.append(make('p', '目前未取得公開簡報', 'conference-missing-link'));
  }
  const online = /線上|網路|視訊|webex|zoom/i.test(event.venue);
  if (!event.cancelled && online && event.end >= state.data.today && !resources.some(link => onlineKinds.includes(link.kind))) {
    detail.append(make('p', '目前未取得公開參加連結', 'conference-missing-link'));
  }
  article.append(clock, company, detail);
  return article;
}

function displayStatus(count) {
  const covered = state.data?.coverage;
  status.textContent = (state.date ? formatDate(state.date) + ' · ' : '') + count + ' 場';
  if (state.data.savedAt) status.textContent += ' · 上次同步 ' + updatedTime.format(new Date(state.data.savedAt));
  if (!covered?.listed || !covered?.otc) status.textContent += ' · 目前顯示已取得的場次，完整資訊可至公開資訊觀測站查詢。';
}

function render() {
  if (!state.data) return;
  const events = state.data.events.filter(event => {
    const inDate = state.date
      ? event.date <= state.date && event.end >= state.date
      : (state.period === 'upcoming') === (event.end >= state.data.today);
    return inDate && (state.market === 'all' || event.market === state.market)
      && (!state.query || normalize(event.code + ' ' + event.name).includes(state.query));
  });
  const upcoming = state.date ? state.date >= state.data.today : state.period === 'upcoming';
  const direction = upcoming === (state.order === 'nearest') ? 1 : -1;
  events.sort((a, b) => direction * a.date.localeCompare(b.date));
  const days = new Map();
  for (const event of events.slice(0, state.limit)) {
    if (!days.has(event.date)) {
      const section = make('section', '', 'panel conference-day');
      const heading = make('h2');
      const time = make('time', displayDay(event.date));
      time.dateTime = event.date;
      heading.append(time);
      section.append(heading);
      days.set(event.date, section);
    }
    days.get(event.date).append(conferenceRow(event));
  }
  list.replaceChildren(...(days.size ? days.values() : [make('p', '目前沒有符合條件的法說會。', 'panel conference-empty')]));
  more.hidden = events.length <= state.limit;
  displayStatus(events.length);
}

async function load(mode) {
  checked.textContent = '正在查詢';
  if (mode !== '0') status.textContent = '正在查詢最新公告…';
  try {
    const response = await fetchSite('/api/conferences?refresh=' + mode, { signal: AbortSignal.timeout(14500) });
    if (!response.ok) throw new Error('公告讀取失敗');
    state.data = await response.json();
    render();
    const failed = mode !== '0' && !state.data.checkedAny;
    checked.textContent = failed ? '更新未完成' : '查詢 ' + queryTime.format(new Date());
    if (failed) status.textContent += ' 本次暫時無法連線更新。';
  } catch {
    checked.textContent = '更新未完成';
    status.textContent = state.data ? '暫時無法重新查詢，畫面保留上次載入的場次。' : '暫時無法載入公告，請點「更新資料」重試。';
  }
}

async function loadPage(force = false) {
  if (refresh.disabled) return;
  refresh.disabled = true;
  try {
    if (!force && !state.data) await load('0');
    await load(force ? '1' : 'auto');
  } finally {
    refresh.disabled = false;
  }
}

function updateList() {
  state.limit = pageSize;
  render();
}

function setDate(value) {
  state.date = date.value = value;
  clearDate.disabled = !value;
  periodButtons.forEach(button => button.setAttribute('aria-pressed', String(!value && button.dataset.conferencePeriod === state.period)));
  updateList();
}

for (const filter of ['period', 'market']) {
  const buttons = document.querySelectorAll('[data-conference-' + filter + ']');
  buttons.forEach(button => button.addEventListener('click', () => {
    state[filter] = button.getAttribute('data-conference-' + filter);
    buttons.forEach(choice => choice.setAttribute('aria-pressed', String(button === choice)));
    if (filter === 'period' && state.date) setDate('');
    else updateList();
  }));
}
sort.addEventListener('change', () => {
  state.order = sort.value;
  updateList();
});
date.addEventListener('change', () => setDate(date.value));
clearDate.addEventListener('click', () => {
  setDate('');
  date.focus();
});
query.value = (new URLSearchParams(location.search).get('stock') ?? '').slice(0, 40);
state.query = normalize(query.value);
byId('conference-search').addEventListener('submit', event => {
  event.preventDefault();
  state.query = normalize(query.value);
  state.limit = pageSize;
  render();
});
query.addEventListener('input', () => {
  if (!query.value && state.query) {
    state.query = '';
    state.limit = pageSize;
    render();
  }
});
more.addEventListener('click', () => {
  state.limit += pageSize;
  render();
});
refresh.addEventListener('click', () => loadPage(true));
window.addEventListener('pageshow', event => {
  if (event.persisted) loadPage();
});
loadPage();
watchPageUpdates(loadPage, 900000);
