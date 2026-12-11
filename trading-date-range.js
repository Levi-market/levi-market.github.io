export function bindTradingDateRange(root, onChange) {
  const track = root.querySelector('#range-track');
  const rail = root.querySelector('#range-rail');
  const startThumb = root.querySelector('#range-start');
  const endThumb = root.querySelector('#range-end');
  const output = root.querySelector('#range-dates');
  const firstDate = root.querySelector('#first-date');
  const lastDate = root.querySelector('#last-date');
  const display = date => date?.replaceAll('-', '/') ?? '';
  let dates = [];
  let selection = null;
  let drag = null;

  function paint(nextDates, range) {
    dates = nextDates;
    root.hidden = !range;
    if (!range) {
      selection = null;
      return null;
    }
    const last = dates.length - 1;
    const firstMatch = dates.findIndex(date => date >= (range.start ?? ''));
    const start = firstMatch < 0 ? last : firstMatch;
    const end = Math.max(start, dates.findLastIndex(date => date <= (range.end ?? dates.at(-1))));
    selection = { start: dates[start], end: dates[end] };
    for (const [thumb, index, min, max] of [[startThumb, start, 0, end], [endThumb, end, start, last]]) {
      thumb.disabled = last < 1;
      thumb.setAttribute('aria-valuemin', Math.max(0, min));
      thumb.setAttribute('aria-valuemax', Math.max(0, max));
      thumb.setAttribute('aria-valuenow', Math.max(0, index));
      thumb.setAttribute('aria-valuetext', display(dates[index]) || '尚無資料');
      rail.style.setProperty('--' + thumb.dataset.bound, (last > 0 ? index / last * 100 : 0) + '%');
    }
    output.textContent = dates.length ? display(selection.start) + ' – ' + display(selection.end) : '尚無資料';
    firstDate.textContent = display(dates[0]);
    lastDate.textContent = display(dates.at(-1));
    return selection;
  }

  function selectDates(anchor, date) {
    if (!anchor || !date) return;
    const [start, end] = anchor <= date ? [anchor, date] : [date, anchor];
    if (start !== selection.start || end !== selection.end) onChange({ start, end });
  }

  function dateAtPointer(event) {
    const { left, width } = rail.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - left) / width));
    return dates[Math.round(fraction * (dates.length - 1))];
  }

  track.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag || !selection) return;
    const date = dateAtPointer(event);
    if (!date) return;
    const bound = event.target.dataset.bound;
    const anchor = bound === 'start' ? selection.end : bound === 'end' ? selection.start : date;
    drag = { id: event.pointerId, anchor };
    track.setPointerCapture(event.pointerId);
    selectDates(anchor, date);
  });
  const move = event => {
    if (drag?.id === event.pointerId) selectDates(drag.anchor, dateAtPointer(event));
  };
  track.addEventListener('pointermove', move);
  track.addEventListener('pointerup', move);
  track.addEventListener('lostpointercapture', () => { drag = null; });

  for (const thumb of [startThumb, endThumb]) {
    thumb.addEventListener('keydown', event => {
      const min = Number(thumb.getAttribute('aria-valuemin'));
      const max = Number(thumb.getAttribute('aria-valuemax'));
      const current = Number(thumb.getAttribute('aria-valuenow'));
      const target = { ArrowLeft: current - 1, ArrowDown: current - 1, ArrowRight: current + 1, ArrowUp: current + 1, Home: min, End: max }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      const anchor = thumb === startThumb ? selection.end : selection.start;
      selectDates(anchor, dates[Math.max(min, Math.min(max, target))]);
    });
  }
  return { paint };
}
