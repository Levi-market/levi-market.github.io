function reportPair(data, source, index) {
  if (index < 1 || data.gaps?.includes(data.days[index])) return null;
  const date = data.days[index];
  const previousDate = data.days[index - 1];
  const after = source[date];
  const before = source[previousDate];
  return before && after ? { before, after } : null;
}

function sharesIn(report, stock) {
  return report[2][stock] ?? 0;
}

function streakLength(data, source, index, stock, direction) {
  let count = 0;
  let earlierUnknown = false;
  for (; index >= 1; index--) {
    const pair = reportPair(data, source, index);
    if (!pair) {
      earlierUnknown = true;
      break;
    }
    const change = sharesIn(pair.after, stock) - sharesIn(pair.before, stock);
    if (Math.sign(change) !== direction) break;
    count++;
  }
  return { count, atLeast: index === 0 || earlierUnknown };
}

function normalizedSignal(before, after, stock) {
  if (!before[1] || !after[1]) return null;
  const expected = sharesIn(before, stock) * after[1] / before[1];
  const adjusted = sharesIn(after, stock) - expected;
  return Math.abs(adjusted) > Math.max(1000, expected * 0.005) ? Math.sign(adjusted) : 0;
}

function availablePair(data, sources, index) {
  for (const source of sources) {
    const pair = reportPair(data, source, index);
    if (pair) return { ...pair, source, index };
  }
  return null;
}

export function latestComparableEtfDate(data) {
  for (let index = data.days.length - 1; index >= 1; index--) {
    const comparable = Object.values(data.reports).some(sources => {
      const pair = availablePair(data, sources, index);
      return pair && (Object.keys(pair.before[2]).length || Object.keys(pair.after[2]).length);
    });
    if (comparable) return data.days[index];
  }
  return data.days.at(-1);
}

function markAggregateStreaks(data, lastIndex, stocks) {
  const sources = Object.keys(data.funds).map(code => [code, data.reports[code] ?? []]);
  const pending = new Set(Object.keys(stocks));
  for (let index = lastIndex; index >= 1 && pending.size; index--) {
    const pairs = sources.flatMap(([fund, reports]) => {
      const pair = availablePair(data, reports, index);
      return pair ? [{ ...pair, fund }] : [];
    });
    if (!pairs.some(pair => Object.keys(pair.before[2]).length || Object.keys(pair.after[2]).length)) break;

    for (const stock of pending) {
      const changes = [];
      let net = 0;
      for (const pair of pairs) {
        const delta = sharesIn(pair.after, stock) - sharesIn(pair.before, stock);
        if (!delta) continue;
        net += delta;
        changes.push({ fund: pair.fund, delta });
      }
      const direction = Math.sign(net);
      const group = stocks[stock];
      if (!direction || (group.streak && group.streak.direction !== direction)) {
        pending.delete(stock);
        continue;
      }
      group.streak ??= { direction, count: 0, atLeast: false };
      group.streak.count++;
      (group.streakDays ??= []).push({ date: data.days[index], net, changes });
    }
  }
  for (const stock of pending) {
    if (stocks[stock].streak) stocks[stock].streak.atLeast = true;
  }
}

export function compareActiveEtfs(data, start, end = start) {
  const firstIndex = Math.max(1, data.days.indexOf(start));
  const lastIndex = data.days.indexOf(end);
  const dayCount = Math.max(0, lastIndex - firstIndex + 1);
  const funds = {};
  const stocks = {};
  for (const [code, [name, market]] of Object.entries(data.funds)) {
    const sources = data.reports[code] ?? [];
    const latest = sources.flatMap(source => Object.keys(source)).sort().at(-1);
    const fund = funds[code] = { code, name, market, latest, days: 0, comparable: false, hasUnits: false, holdings: false, moves: [] };
    const deltas = new Map();
    const pairs = [];
    for (let index = firstIndex; index <= lastIndex; index++) {
      const pair = availablePair(data, sources, index);
      if (!pair) continue;
      pairs.push(pair);
      const held = new Set([...Object.keys(pair.before[2]), ...Object.keys(pair.after[2])]);
      fund.holdings ||= Boolean(held.size);
      for (const stock of held) {
        const change = sharesIn(pair.after, stock) - sharesIn(pair.before, stock);
        if (change) deltas.set(stock, (deltas.get(stock) ?? 0) + change);
      }
    }
    fund.days = pairs.length;
    fund.comparable = pairs.length > 0;
    if (!fund.comparable) continue;
    const firstPair = pairs[0];
    const lastPair = pairs.at(-1);
    const consistent = pairs.length === dayCount && pairs.every(pair => pair.source === firstPair.source);
    fund.hasUnits = Boolean(consistent && firstPair.before[1] && lastPair.after[1]);
    for (const [stock, delta] of deltas) {
      if (!delta) continue;
      const endDirection = lastPair.index === lastIndex
        ? Math.sign(sharesIn(lastPair.after, stock) - sharesIn(lastPair.before, stock))
        : 0;
      const move = {
        fund: code, stock, delta,
        signal: consistent ? normalizedSignal(firstPair.before, lastPair.after, stock) : 'incomplete',
        streak: endDirection ? { ...streakLength(data, lastPair.source, lastIndex, stock, endDirection), direction: endDirection } : null,
      };
      fund.moves.push(move);
      const group = stocks[stock] ??= { stock, delta: 0, added: 0, reduced: 0, moves: [], streak: null };
      group.moves.push(move);
      group.delta += delta;
      if (delta > 0) group.added += delta;
      else group.reduced += delta;
    }
  }
  markAggregateStreaks(data, lastIndex, stocks);
  return { start, end, dayCount, funds, stocks };
}
