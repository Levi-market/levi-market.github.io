// Keep long-lived tabs current without making requests from hidden tabs.
export function watchPageUpdates(refresh, interval) {
  let lastCheck = Date.now();
  let inFlight = false;
  const delay = () => typeof interval === 'function' ? interval() : interval;

  async function check() {
    if (document.hidden || inFlight || Date.now() - lastCheck < delay()) return;
    inFlight = true;
    lastCheck = Date.now();
    try {
      await refresh();
    } catch (error) {
      console.warn('網頁自動更新暫時失敗', error);
    } finally {
      inFlight = false;
    }
  }

  setInterval(check, 60000);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('online', check);
}

const marketClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  weekday: 'short', hour: '2-digit', hourCycle: 'h23',
});

export function marketUpdateWindow(startHour = 15) {
  const {year, month, day, weekday, hour} = Object.fromEntries(marketClock.formatToParts()
    .map(({type, value}) => [type, value]));
  return {
    today: [year, month, day].join('-'),
    active: weekday !== 'Sat' && weekday !== 'Sun' && Number(hour) >= startHour && Number(hour) < 23,
  };
}
