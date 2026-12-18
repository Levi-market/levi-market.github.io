const clauseNumbers = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四'];

// The 12/17 close is the first basis for a next-session estimate under the 12/18 rules.
const revisedAlertBasis = '2026-12-17';

export function alertFirstClause(market, basis) {
  if (basis >= revisedAlertBasis) return {target:35, difference:30, alternate:null};
  const listed = market === 'listed';
  return {target:listed ? 32 : 30, difference:20,
    alternate:{target:listed ? 25 : 23, strict:listed, gap:listed ? 50 : 40}};
}

export function alignedAlertStandards(market, basis) {
  return market === 'listed' || basis >= revisedAlertBasis;
}

export function noticeClauses(text, explicit = false) {
  const compact = text.normalize('NFKC').replace(/\s/g, '');
  const scope = explicit ? /第[四4]條(?:第[一1]項)?((?:第[一二三四五六七八九十0-9]+款(?:[、及與或]|至)?)+)/g : null;
  const references = scope ? [...compact.matchAll(scope)].map(([, clauses]) => clauses).join('、')
    .replace(/第[一二三四五六七八九十0-9]+款至第[一二三四五六七八九十0-9]+款/g, '') : compact;
  const numbers = [...references.matchAll(/第([一二三四五六七八九十]+|\d+)款/g)]
    .map(([, number]) => /^\d+$/.test(number) ? Number(number) : clauseNumbers.indexOf(number) + 1)
    .filter(number => number >= 1 && number <= clauseNumbers.length);
  return [...new Set(numbers)].sort((a, b) => a - b);
}

import { watchPageUpdates } from '/live-refresh.js';
import { fetchSite } from '/site-api.js';

const byId = id => document.getElementById(id);
const refresh = byId('alerts-refresh');
const marketName = {listed:'上市', otc:'上櫃'};
const views = {
  risk:{title:'處置預警', columns:['股票', '市場', '最快時間', '官方累計情形', '來源']},
  disposal:{title:'公告處置', columns:['股票', '市場', '處置狀態', '處置期間', '觸發條款與原因', '來源']},
  notice:{title:'注意股', columns:['股票', '市場', '公告日', '觸發條款與原因', '來源']},
};
const sourcePages = {
  listed:{risk:'https://www.twse.com.tw/announcement/notetrans?response=html', disposal:'https://www.twse.com.tw/zh/announcement/punish.html', notice:'https://www.twse.com.tw/zh/announcement/notice.html'},
  otc:{risk:'https://www.tpex.org.tw/zh-tw/announce/market/warning.html', disposal:'https://www.tpex.org.tw/zh-tw/announce/market/disposal.html', notice:'https://www.tpex.org.tw/zh-tw/announce/market/attention.html'},
};
const timeFormat = new Intl.DateTimeFormat('zh-TW', {timeZone:'Asia/Taipei', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
const isoDate = date => date?.replaceAll('-', '/') ?? '—';
const state = {view:'risk', market:'all', data:null, loading:false};
const levelQueries = new Map();
const priceFormat = new Intl.NumberFormat('zh-TW', {maximumFractionDigits:2});
const lotFormat = new Intl.NumberFormat('zh-TW', {maximumFractionDigits:1});
const signedPct = n => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
const forecastPaths = {
  three:{label:'連續第 1 款', target:3, clauses:'第 1 款', anchor:'alerts-disposal-clause-1'},
  five:{label:'連續第 1 至 8 款', target:5, clauses:'第 1 至 8 款之一', anchor:'alerts-disposal-clause-2'},
  ten:{label:'近 10 個營業日', target:6, clauses:'第 1 至 8 款之一', anchor:'alerts-disposal-clause-2'},
  thirty:{label:'近 30 個營業日', target:12, clauses:'第 1 至 8 款之一', anchor:'alerts-disposal-clause-2'},
};

function create(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function markets() {
  return state.market === 'all' ? Object.keys(marketName) : [state.market];
}

function rowsFor(view) {
  const feeds = state.data?.feeds;
  if (!feeds) return [];
  const today = state.data.today;
  const recentDisposal = new Date(Date.parse(today) - 30 * 86400000).toISOString().slice(0, 10);
  return markets().flatMap(market => {
    const feed = feeds[`${market}.${view}`];
    if (!feed) return [];
    const showHistory = byId('alerts-history').checked;
    const current = new Map();
    if (view === 'disposal' && !showHistory) {
      for (const row of feed.rows) {
        if (row.start <= today && row.end >= today && row.date > (current.get(row.code)?.date ?? '')) current.set(row.code, row);
      }
    }
    return feed.rows.filter(row => {
      if (view === 'disposal') return showHistory ? row.end >= recentDisposal : row.start > today || current.get(row.code) === row;
      if (view === 'notice') return byId('alerts-period').value === 'all' || row.date === feed.basis;
      return true;
    }).map(row => ({...row, market}));
  });
}

function officialLink(row, view, label) {
  const url = new URL(sourcePages[row.market][view]);
  if (view !== 'risk') {
    const compact = date => date.replaceAll('-', '');
    const from = view === 'disposal' ? row.start : row.date;
    const until = view === 'disposal' ? row.end : row.date;
    url.searchParams.set('startDate', compact(from));
    url.searchParams.set('endDate', compact(until));
    if (row.market === 'listed') {
      url.searchParams.set('stockNo', row.code);
      url.searchParams.set('querytype', view === 'disposal' ? '3' : '2');
    } else {
      url.searchParams.set('code', row.code);
      if (view === 'notice') url.searchParams.set('type', 'code');
    }
  }
  const link = create('a', label);
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function disposalClauses(row) {
  // The announcement also cites legal bases for measures. Read the cause separately.
  const cause = row.detail?.normalize('NFKC')
    .match(/處置原因\s*:\s*([\s\S]*?)(?=\n\s*[\d.*、\s]*處置(?:起訖|起迄)?(?:期間|時間|措施|內容)|$)/)?.[1] ?? '';
  const reason = `${row.reason ?? ''} ${cause}`.normalize('NFKC').replace(/\s/g, '');
  const three = /連續[三3](?:次|個?營業日)/.test(reason);
  const five = /連續[五5](?:次|個?營業日)/.test(reason);
  const accumulated = five || /(?:近|最近)(?:十|10)個?營業日(?:內)?(?:已有|有|達)[六6]/.test(reason)
    || /(?:近|最近)(?:三十|30)個?營業日(?:內)?(?:已有|有|達)(?:十二|12)/.test(reason);
  const dayTrading = (three || five) && /達(?:到)?(?:當日)?沖銷|及(?:當日)?沖銷|第[四4]條第[一1]項第(?:十三|13)款/.test(reason);
  const attention = new Set(noticeClauses(reason, true));
  if (three) attention.add(1);
  if (dayTrading) attention.add(13);
  const references = [...attention].sort((a, b) => a - b)
    .map(number => [`第 4 條第 1 項第 ${number} 款`, `alerts-clause-${number}`]);
  if (accumulated) references.unshift(['第 4 條第 1 項第 1 至 8 款累計', 'alerts-disposal-clause-2']);
  if (three) references.push(['第 6 條第 1 項第 1 款', 'alerts-disposal-clause-1']);
  if (accumulated) references.push(['第 6 條第 1 項第 2 款', 'alerts-disposal-clause-2']);
  if (dayTrading) references.push(['第 6 條第 4 項', 'alerts-disposal-day-trading']);
  if (/第[六6]條第[五5]項/.test(reason)) references.push(['第 6 條第 5 項', 'alerts-disposal-review']);
  const legalText = `${reason} ${row.detail ?? ''}`.normalize('NFKC').replace(/\s/g, '');
  const flexible = row.market === 'listed' ? /第[六6]條第(?:十一|11)項/ : /第[六6]條第(?:十二|12)項/;
  if (flexible.test(legalText)) references.push(['彈性處置', 'alerts-disposal-flexible']);
  return references;
}

function reasonCell(references, reason) {
  const cell = create('td');
  const triggers = create('div', undefined, 'alerts-trigger');
  for (const [label, anchor] of references) {
    const link = create('a', label);
    link.href = `#${anchor}`;
    triggers.append(link);
  }
  if (!references.length) triggers.append(create('span', '公告未列明觸發款項'));
  cell.append(triggers);
  if (reason) cell.append(create('div', reason, 'alerts-reason'));
  return cell;
}

function sourceCell(row, view) {
  const cell = create('td', undefined, 'alerts-source');
  const agency = row.market === 'listed' ? '證交所' : '櫃買中心';
  const label = view === 'disposal' ? '查看處置公告內容' : '查看注意公告';
  if (view === 'risk') {
    cell.append(officialLink(row, view, agency));
  } else {
    const line = create('div', undefined, 'alerts-source-links');
    if (view === 'disposal' && row.detail) {
      const disclosure = create('details');
      disclosure.append(create('summary', label), create('p', row.detail));
      const small = create('small');
      small.append(officialLink(row, view, agency));
      line.append(disclosure, small);
    } else {
      line.append(officialLink(row, view, label), create('small', agency));
    }
    cell.append(line);
  }
  return cell;
}

function chip(value, tone) {
  const badge = create('span', value, 'alerts-chip');
  if (tone) badge.dataset.tone = tone;
  return badge;
}

function liveDisposal(row) {
  return state.data.feeds?.[`${row.market}.disposal`]?.rows
    .filter(item => item.code === row.code && item.end >= state.data.today)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
}

function warningClause(warning) {
  const reason = warning.detail.normalize('NFKC').replace(/\s/g, '');
  if (/連續[二2](?:次|個?營業日)/.test(reason)) return '第 1 款';
  if (/連續[四4](?:次|個?營業日)|(?:十|10|三十|30)個?營業日/.test(reason)) return '第 1 至 8 款之一';
  return '符合官方預警的款項';
}

function attentionFocus(clause, market, basis) {
  const aligned = alignedAlertStandards(market, basis);
  const third = aligned ? 25 : 27;
  const first = alertFirstClause(market, basis);
  const alternate = first.alternate;
  const priceGap = alternate ? `，或${alternate.strict ? '超過' : '達'} ${alternate.target}% 且起迄價差至少 ${alternate.gap} 元` : '';
  const byClause = {
    1:`近 6 日累計漲跌幅超過 ${first.target}%${priceGap}。一般還須與全體及同類證券的平均漲跌幅各相差至少 ${first.difference} 個百分點。`,
    2:aligned
      ? '近 30、60 或 90 日起迄漲跌幅分別超過 100%、130% 或 160%，與全體及同類證券的差幅各至少為 85、110 或 135 個百分點，並檢查當日價格是否同向。'
      : '留意 30、60 或 90 個營業日起迄價格的漲跌幅、與市場及同類證券的差幅，以及當日價格是否同向。',
    3:`近 6 日累計漲跌幅超過 ${third}%，且當日量達近 60 日均量的 5 倍以上。漲跌幅與量能還須符合相對市場條件。`,
    4:aligned
      ? '近 6 日累計漲跌幅超過 25%，當日週轉率至少 10%，且較全體證券平均至少高 5 個百分點。漲跌幅還須符合相對市場條件。'
      : '留意近 6 日累計漲跌幅與當日週轉率是否同時異常，並與市場基準比較。',
    5:aligned
      ? '近 6 日累計漲跌幅超過 25%。單一券商的集中度基準為超過 25%、成交超過 500 交易單位，另須核對分支機構及漲跌幅差幅規定。'
      : '留意近 6 日累計漲跌幅是否仍異常，以及單一券商的當日買進或賣出是否過度集中。',
    6:aligned
      ? '留意本益比、股價淨值比、當日週轉率及成交量。正本益比門檻為 60 倍以上，股價淨值比為 6 倍以上，成交至少 3,000 交易單位，並另須核對相對估值或買賣金額集中度。'
      : '留意本益比、股價淨值比與當日週轉率，以及同業估值、券商或投資人交易金額的集中度。',
    7:aligned
      ? '近 6 日累計漲跌幅超過 25%。前一營業日券資比、融資使用率及融券使用率分別須達 20%、25% 及 15%，另須核對券資比放大倍數與漲跌幅差幅。'
      : '留意近 6 日累計漲跌幅是否仍異常，以及券資比是否明顯攀升。',
    8:'留意臺灣存託憑證與海外原股的溢折價差幅。',
    9:'留意近 6 日均量與當日量是否都達近 60 日均量的 5 倍以上，並符合相對市場的差距。',
    10:aligned
      ? '近 6 日累計週轉率超過 50%，較全體平均至少高 40 個百分點；當日至少 10%，且較全體平均至少高 5 個百分點。'
      : '留意近 6 日累計週轉率與當日週轉率是否同時偏高，並達市場比較門檻。',
    11:'留意近 6 日起迄的價格差額是否達該價格級距，並確認當日為該期間最高或最低價。',
    12:`留意前一營業日的借券賣出量是否達近 60 日均量的 ${aligned ? 5 : 4} 倍，且近 6 日借券賣出占總成交量${aligned ? '達 12% 以上' : '超過 9%'}。`,
    13:`前一營業日與截至該日近 6 日的當沖成交量占比都須超過 60%。前一營業日還須滿足週轉率超過 5%、成交額超過 ${aligned ? '5 億' : '2 億'}元、當沖量超過 ${aligned ? '5,000' : '2,000'} 交易單位。近期已因第 13 款被公告時，還有當沖量比較的除外規定。`,
    14:'由監視業務督導會報依個案決議。',
  };
  return byClause[clause];
}

function noticeOutlook(row) {
  const feed = state.data.feeds[`${row.market}.notice`];
  const risk = state.data.feeds[`${row.market}.risk`];
  const disposal = liveDisposal(row);
  const warning = risk?.basis === feed.basis && risk.basis > (disposal?.date ?? '')
    && risk.rows.find(item => item.code === row.code);
  const progress = feed.forecasts?.[row.code];
  const paths = progress ? Object.entries(forecastPaths).map(([key, path]) => ({...path, ...progress[key]})) : [];
  const closest = paths.filter(path => path.count && path.days > 0 && path.days < path.target)
    .sort((a, b) => a.days - b.days)[0];
  return {basis:feed.basis, warning, paths, closest, disposal};
}

function levelRows(result, market) {
  const fragment = document.createDocumentFragment();
  const {basis, close, prices, volumes, source} = result;
  const meta = create('div', undefined, 'alerts-level-meta');
  const closing = create('div');
  closing.append(create('span', `${isoDate(basis)} 收盤`), create('strong', `${priceFormat.format(close)} 元`));
  meta.append(closing, create('span', '試算下一營業日'));
  fragment.append(meta);
  const priceSection = create('section', undefined, 'alerts-level-section alerts-level-price');
  priceSection.append(create('h3', '股價門檻'));
  if (prices) {
    const grid = create('div', undefined, 'alerts-level-grid');
    for (const row of prices.rows) {
      const line = create('div', undefined, 'alerts-level-line');
      const condition = create('div', undefined, 'alerts-level-condition');
      condition.append(create('strong', `第 ${row.clause} 款`),
        create('small', `6 日累計幅度 ${row.strict ? '>' : '≥'} ${row.target}%${row.gap ? ` ＋ 價差 ≥ ${row.gap} 元` : row.clause === 3 ? ' ＋ 放量' : ''}`));
      line.append(condition);
      for (const direction of ['up', 'down']) {
        const level = row[direction];
        const up = direction === 'up';
        const cell = create('div', undefined, `alerts-level-quote alerts-level-${direction}`);
        cell.append(create('small', up ? '累計上漲' : '累計下跌', 'alerts-level-direction'));
        if (level > 0) {
          const outside = up ? level > prices.limits.up : level < prices.limits.down;
          if (outside) cell.dataset.state = 'outside';
          cell.append(create('strong', `${up ? '≥' : '≤'} ${priceFormat.format(level)} 元`),
            create('small', outside ? '超出一般單日漲跌幅' : `較前收 ${signedPct((level / close - 1) * 100)}`));
        } else {
          cell.dataset.state = 'unavailable';
          cell.append(create('small', '此方向無可用價位'));
        }
        line.append(cell);
      }
      grid.append(line);
    }
    const gapBasis = prices.rows.some(row => row.gap)
      ? ` · 價差起點 ${isoDate(prices.startDate)} 收盤 ${priceFormat.format(prices.startClose)} 元` : '';
    const firstDifference = prices.firstDifference ?? alertFirstClause(market, basis).difference;
    priceSection.append(create('p', `已知 5 個營業日累計 ${signedPct(prices.prior)}${gapBasis}`),
      grid, create('p', `第 1 款、第 3 款一般還須與全體及同類證券的平均漲跌幅各相差至少 ${firstDifference}、20 個百分點。第 4、5、7 款也可參考第 3 款價位，但分別要看週轉率、券商集中度與券資比。以基準日收盤作為下一日參考價，除權息會改變結果。`));
  } else {
    priceSection.append(create('p', '近期收盤或參考價資料不足，暫無個股價格門檻。'));
  }
  const volumeSection = create('section', undefined, 'alerts-level-section alerts-level-volume');
  volumeSection.append(create('h3', '成交量門檻'));
  if (volumes) {
    const volumeRows = create('dl', undefined, 'alerts-level-volumes');
    for (const [label, quantity] of [['第 3 款 · 當日放量', volumes.third], ['第 9 款 · 當日及近 6 日放量', volumes.ninth]]) {
      const threshold = create('div');
      threshold.append(create('dt', label), create('dd', `約 ${lotFormat.format(quantity)} 張以上`));
      volumeRows.append(threshold);
    }
    const reference = Number.isFinite(volumes.last) ? ` · 基準日成交 ${lotFormat.format(volumes.last)} 張` : '';
    const aligned = alignedAlertStandards(market, basis);
    const turnover = aligned ? '0.1%' : '1%';
    volumeSection.append(create('p', `前 59 個營業日日均量 ${lotFormat.format(volumes.mean)} 張${reference}`), volumeRows,
      create('p', `5 倍門檻的 60 日均量包含試算日。放量倍數還須與全體證券的平均值相差至少 4 倍。第 3 款要同時達價格條件與週轉率至少 ${turnover}。第 9 款通常還須週轉率超過 ${turnover}、成交金額超過 ${aligned ? '3,000 萬' : '2,000 萬'}元，並檢查除外規定。`));
  } else {
    volumeSection.append(create('p', '近 59 個營業日的成交量資料尚未齊全，暫無張數門檻。'));
  }
  const link = create('a', '官方個股成交資料');
  link.href = source;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  fragment.append(priceSection, volumeSection, link);
  return fragment;
}

function levelDisclosure(row) {
  const details = create('details', undefined, 'alerts-levels');
  details.append(create('summary', '股價與成交量試算'));
  const body = create('div', undefined, 'alerts-level-body');
  body.setAttribute('aria-live', 'polite');
  details.append(body);
  let rendered = false;
  let loading = false;
  details.addEventListener('toggle', async () => {
    if (!details.open || rendered || loading) return;
    loading = true;
    body.textContent = '正在讀取官方個股行情…';
    const key = [row.market, row.code, state.data.checkedAt].join('/');
    const params = new URLSearchParams({market:row.market, code:row.code, rules:'20261218'});
    if (!levelQueries.has(key)) {
      levelQueries.set(key, fetchSite('/api/market-alerts/levels?' + params, {signal:AbortSignal.timeout(14000)})
        .then(async res => {
          const result = await res.json();
          if (!res.ok) throw new Error(result.error);
          return result;
        }));
    }
    try {
      const result = await levelQueries.get(key);
      body.replaceChildren(levelRows(result, row.market));
      rendered = true;
    } catch (error) {
      levelQueries.delete(key);
      body.textContent = '官方個股行情或交易日資料尚未齊全。收合後重新展開可再查詢。';
    } finally {
      loading = false;
    }
  });
  return details;
}

function noticeOutlookBlock(outlook, clauses, market) {
  const panel = create('div', undefined, 'alerts-outlook');
  const {basis, warning, paths, closest, disposal} = outlook;
  if (disposal) {
    panel.append(chip(disposal.start > state.data.today ? '已公告 · 即將生效' : '處置中', 'active'),
      create('p', `${isoDate(disposal.start)} 至 ${isoDate(disposal.end)}`));
  }
  if (warning) {
    panel.append(chip(`官方預警 · 再 1 個營業日可能公告${disposal ? '再處置' : '處置'}`, 'risk'),
      create('p', `若下一營業日再因${warningClause(warning)}被公告注意，可能當日公告處置，最快次一營業日生效。`));
  } else if (!disposal && closest) {
    const {days, count, target, label, clauses:required, anchor} = closest;
    panel.append(chip(`試算 · 最快再 ${days} 個營業日可能公告處置`, days === 1 ? 'risk' : undefined));
    const line = create('p');
    const link = create('a', required);
    link.href = `#${anchor}`;
    line.append(`${label}已累計 ${count} / ${target} 日。若接下來 ${days} 個營業日都因`, link, '被公告注意，處置最快可自公告後下一營業日生效。');
    panel.append(line);
  } else if (!disposal) {
    let label = '累計資料不足';
    if (paths.length) label = paths.some(path => !path.days) ? '公開紀錄曾達累計門檻，請核對處置公告' : '目前無即將達標的累計路徑';
    panel.append(create('strong', label));
  }

  const [primary, ...others] = clauses;
  if (clauses.length && clauses.every(clause => clause > 8)) {
    panel.append(create('p', '本筆公告的款項不列入一般處置累計。涉及個案審議時依官方公告。'));
  }
  if (primary) {
    const line = create('p');
    line.append(create('strong', `第 ${primary} 款再列注意　`), attentionFocus(primary, market, basis));
    panel.append(line);
  }
  if (paths.length || others.length || warning || basis) {
    const detail = create('details', undefined, 'alerts-outlook-details');
    detail.append(create('summary', others.length ? '查看其他觸發條件與累計' : '查看累計與基準日'));
    const overview = create('div', undefined, 'alerts-outlook-overview');
    const reference = create('p', undefined, 'alerts-outlook-basis');
    reference.append('公告基準日', create('strong', isoDate(basis)));
    overview.append(reference);
    if (warning) overview.append(create('p', `官方累計　${warning.detail}`));
    if (paths.length) {
      const counts = create('ul', undefined, 'alerts-outlook-counts');
      counts.setAttribute('role', 'list');
      for (const path of paths) {
        const {label, count, target} = path;
        const item = create('li');
        if (path === closest) item.dataset.closest = '';
        const metric = create('div', undefined, 'alerts-outlook-metric');
        metric.append(create('span', label), create('strong', `${count} / ${target} 日`));
        const progress = create('progress');
        progress.max = target;
        progress.value = count;
        progress.setAttribute('aria-hidden', 'true');
        item.append(metric, progress);
        if (path === closest) item.append(create('small', '最接近門檻'));
        counts.append(item);
      }
      overview.append(counts);
    }
    if (others.length) {
      const points = create('ul');
      for (const number of others) points.append(create('li', `第 ${number} 款　${attentionFocus(number, market, basis)}`));
      overview.append(points);
    }
    detail.append(overview);
    panel.append(detail);
  }
  return panel;
}

function makeRow(row) {
  const tr = create('tr');
  tr.setAttribute('role', 'row');
  const name = create('td', undefined, 'alerts-stock');
  name.append(create('strong', row.name), create('small', row.code));
  tr.append(name, create('td', marketName[row.market], 'alerts-nowrap'));

  if (state.view === 'risk') {
    const timing = create('td', undefined, 'alerts-timing-cell');
    const recent = liveDisposal(row);
    if (recent?.date >= row.date) timing.append(chip('已公告處置', 'active'), create('small', `${isoDate(recent.start)} 起`));
    else {
      timing.append(chip('最快第 2 個營業日', 'risk'), create('small', `下一營業日須再因${warningClause(row)}被公告注意`));
      if (recent?.start <= state.data.today) timing.append(create('small', `現行處置至 ${isoDate(recent.end)}`));
    }
    const history = create('td', row.detail, 'alerts-entry');
    if (/^[1-9]\d{3}$/.test(row.code)) history.append(levelDisclosure(row));
    tr.append(timing, history);
  } else if (state.view === 'disposal') {
    const status = row.start > state.data.today ? 'upcoming' : row.end < state.data.today ? 'ended' : 'active';
    const statusCell = create('td', undefined, 'alerts-timing-cell');
    const phase = {first:'第一次處置', repeat:'第二次（含以上）'}[row.phase];
    statusCell.append(chip({upcoming:'即將生效', ended:'已結束', active:'處置中'}[status], status), create('small', phase ?? (row.measure || '公告未註明次數')));
    const dates = create('td', undefined, 'alerts-nowrap alerts-timing-cell');
    dates.append(create('span', isoDate(row.start)), create('small', `至 ${isoDate(row.end)}`));
    tr.append(statusCell, dates, reasonCell(disposalClauses(row), row.reason));
  } else {
    const clauses = noticeClauses(row.detail ?? '');
    const references = clauses.map(number => [
      `第 4 條第 1 項第 ${number} 款`, `alerts-clause-${number}`,
    ]);
    const reason = reasonCell(references, row.detail);
    reason.className = 'alerts-entry';
    reason.append(noticeOutlookBlock(row.outlook, clauses, row.market));
    if (/^[1-9]\d{3}$/.test(row.code)) reason.append(levelDisclosure(row));
    tr.append(create('td', isoDate(row.date), 'alerts-nowrap'), reason);
  }
  tr.append(sourceCell(row, state.view));
  for (const cell of tr.children) cell.setAttribute('role', 'cell');
  return tr;
}

function render() {
  const {view, data} = state;
  const scope = markets();
  const query = byId('alerts-search').value.normalize('NFKC').trim().toLowerCase();
  let rows = rowsFor(view).filter(row => `${row.code} ${row.name}`.normalize('NFKC').toLowerCase().includes(query));
  if (view === 'notice') {
    rows = rows.map(row => ({...row, outlook:noticeOutlook(row)}));
    if (byId('alerts-near-disposal').checked) rows = rows.filter(({outlook}) => outlook.warning || (!outlook.disposal && outlook.closest?.days === 1));
  }
  rows.sort((a, b) => {
    if (view === 'disposal') return Number(a.end < data.today) - Number(b.end < data.today) || a.start.localeCompare(b.start) || a.code.localeCompare(b.code);
    return b.date.localeCompare(a.date) || a.code.localeCompare(b.code);
  });
  for (const kind of Object.keys(views)) {
    const loaded = scope.some(market => data?.feeds?.[`${market}.${kind}`]);
    byId(`alerts-count-${kind}`).textContent = loaded ? rowsFor(kind).length : '—';
  }
  byId('alerts-title').textContent = views[view].title;
  byId('alerts-basis').textContent = scope.map(market => {
    const feed = data?.feeds?.[`${market}.${view}`];
    if (view === 'disposal' && feed?.sourceAsOf && feed.sourceAsOf !== feed.basis) {
      const latest = feed.basis ? `最新公告 ${isoDate(feed.basis)}` : '近期無公告';
      return `${marketName[market]} 資料更新至 ${isoDate(feed.sourceAsOf)}（${latest}）`;
    }
    return `${marketName[market]} ${feed?.basis ? isoDate(feed.basis) : feed ? '近期無公告' : '待更新'}`;
  }).join('　·　');
  byId('alerts-timing').hidden = view !== 'risk';
  byId('alerts-options').hidden = view === 'risk';
  byId('alerts-history-label').hidden = view !== 'disposal';
  byId('alerts-period-label').hidden = view !== 'notice';
  byId('alerts-near-label').hidden = view !== 'notice';
  byId('alerts-outlook-note').hidden = view !== 'notice';
  const status = byId('alerts-status');
  const unavailable = scope.filter(market => !data?.feeds?.[`${market}.${view}`] || data?.errors?.includes(`${market}.${view}`));
  const statusMessages = [];
  if (state.loading) statusMessages.push('正在向官方來源讀取資料…');
  else {
    if (unavailable.length) statusMessages.push(`${unavailable.map(market => marketName[market]).join('、')}來源暫時無法更新，有已取得的公告時會保留顯示。`);
    if (rows.length) statusMessages.push(`共 ${rows.length} 筆${data?.checkedAt ? ' · 最近查詢 ' + timeFormat.format(new Date(data.checkedAt)) : ''}`);
    else if (unavailable.length < scope.length) statusMessages.push(query ? '查無符合條件與個股查詢的股票。' : '目前所選市場沒有符合條件的股票。');
  }
  status.toggleAttribute('data-warning', !state.loading && unavailable.length > 0);
  status.textContent = statusMessages.join(' ');
  byId('alerts-scroll').hidden = !rows.length;
  byId('alerts-table').dataset.view = view;
  const head = create('tr');
  head.setAttribute('role', 'row');
  for (const label of views[view].columns) {
    const cell = create('th', label);
    cell.setAttribute('role', 'columnheader');
    cell.scope = 'col';
    head.append(cell);
  }
  byId('alerts-head').replaceChildren(head);
  byId('alerts-body').replaceChildren(...rows.map(makeRow));
}

async function update(mode) {
  if (state.loading) return;
  state.loading = true;
  refresh.disabled = true;
  render();
  try {
    const response = await fetchSite(`/api/market-alerts?refresh=${mode}`, {signal:AbortSignal.timeout(17000)});
    if (!response.ok) throw new Error('公告來源暫時無法取得');
    state.data = await response.json();
    levelQueries.clear();
  } catch {
    if (state.data) {
      state.data.errors = Object.keys(state.data.feeds);
    }
  } finally {
    state.loading = false;
    refresh.disabled = false;
    render();
  }
}

for (const key of ['view', 'market']) {
  const buttons = document.querySelectorAll(`[data-${key}]`);
  for (const button of buttons) button.addEventListener('click', () => {
    state[key] = button.dataset[key];
    for (const item of buttons) item.setAttribute('aria-pressed', String(item === button));
    render();
  });
}
for (const id of ['alerts-search', 'alerts-history', 'alerts-period', 'alerts-near-disposal']) byId(id).addEventListener('input', render);
refresh.addEventListener('click', () => update('1'));
update('auto');
watchPageUpdates(() => update('auto'), 300000);
