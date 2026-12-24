/* Beat the robot: trade a hidden stretch of real history day by day against a robot and just holding. */
(function () {
  'use strict';
  const A = window.TLApp;
  const { makeChart, fmt, esc, css, T } = window.TLCharts;
  const $ = (id) => document.getElementById(id);
  const FEE = 0.001; // fee + slippage per trade
  const SKEY = 'tradinglab.game';
  const RANDOM_POOL = ['USMKT', 'USMKT', 'SPY', 'QQQ', 'IWM', 'DIA', 'EFA', 'EEM', 'GLD', 'TLT', 'XLE', 'XLK', 'XLF', 'AAPL', 'MSFT', 'KO', 'JPM', 'XOM'];
  const CRASHES = [
    { sym: 'USMKT', start: '1929-06-03', days: 252, name: 'the 1929 crash' },
    { sym: 'USMKT', start: '1937-03-01', days: 252, name: 'the 1937 crash' },
    { sym: 'USMKT', start: '1973-01-02', days: 504, name: 'the 1973–74 bear market' },
    { sym: 'USMKT', start: '1987-06-01', days: 252, name: 'Black Monday 1987' },
    { sym: 'SPY', start: '2000-03-01', days: 504, name: 'the dot-com bust' },
    { sym: 'SPY', start: '2007-10-01', days: 504, name: 'the 2008 financial crisis' },
    { sym: 'SPY', start: '2020-01-02', days: 252, name: 'the 2020 COVID crash' },
    { sym: 'SPY', start: '2022-01-03', days: 252, name: 'the 2022 bear market' },
    { sym: 'QQQ', start: '2000-01-03', days: 504, name: 'the Nasdaq bubble bursting' },
  ];
  let G = null, chart = null, priceS = null, timer = 0;

  function stats() { try { return Object.assign({ played: 0, beatRobot: 0, beatHold: 0 }, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch (e) { return { played: 0, beatRobot: 0, beatHold: 0 }; } }
  function saveStats(x) { try { localStorage.setItem(SKEY, JSON.stringify(x)); } catch (e) { /* storage blocked */ } }
  function renderStats() {
    const x = stats();
    $('gStats').textContent = x.played ? `Played ${x.played} · beat the robot ${x.beatRobot} · beat just holding ${x.beatHold}` : 'No games yet.';
  }

  async function start() {
    stopTimer();
    try { await deal(); } catch (e) {
      // No connection and no saved copy of that one: the S&P 500 is always kept on the device.
      try { await deal('SPY'); } catch (e2) { A.toast({ title: "There's nothing to play yet.", body: e2.message, actions: [{ label: 'Try again', run: start }] }); }
    }
  }
  async function deal(only) {
    const mode = $('gMode').value, robotId = $('gRobot').value, len = +$('gLen').value;
    let pick;
    if (mode === 'crash') { const list = CRASHES.filter(c => !only || c.sym === only); pick = list[Math.floor(Math.random() * list.length)]; }
    else {
      const sym = only || RANDOM_POOL[Math.floor(Math.random() * RANDOM_POOL.length)];
      pick = { sym, days: len };
    }
    const s = await A.loadSeries(pick.sym);
    let from;
    // Not day 0: the robot's backtest starts on day 1 at the earliest, so its money would show a day ahead.
    if (pick.start) from = Math.max(1, TL.indexOnOrAfter(s, A.isoToDay(pick.start)));
    else from = TL.WARM + 60 + Math.floor(Math.random() * Math.max(1, s.n - pick.days - TL.WARM - 62));
    const to = Math.min(s.n - 1, from + pick.days);
    const robot = A.getStrategy(robotId);
    const r = TL.backtest(s, robot, { from, to, capital: 10000, fee: 0.05, slip: 0.05 });
    G = { s, from, to, k: from, pick, robot, r, cash: 10000, shares: 0, pending: null, trades: [], done: false };
    $('gSetup').classList.add('hidden'); $('gPlay').classList.remove('hidden'); $('gEnd').classList.add('hidden'); $('gBtns').classList.remove('hidden'); $('gKeys').classList.remove('hidden');
    setupChart();
    render();
  }

  function setupChart() {
    if (!chart) {
      // Theme changes reapply the shared chart options, so put the game's own back afterwards.
      const gameOpts = { timeScale: { visible: false, rightOffset: 8 }, crosshair: { vertLine: { labelVisible: false } }, handleScroll: false, handleScale: false };
      chart = makeChart($('gChart'), () => { chart.chart.applyOptions(gameOpts); if (priceS) priceS.applyOptions({ color: css('--ink') }); });
      chart.chart.applyOptions(gameOpts);
    }
    if (priceS) chart.chart.removeSeries(priceS);
    priceS = chart.chart.addLineSeries({ color: css('--ink'), lineWidth: 3, priceLineVisible: false, lastValueVisible: true });
    const { s, from } = G, base = s.close[from], pts = [];
    for (let i = Math.max(0, from - 60); i <= from; i++) pts.push({ time: T(s.t[i]), value: s.close[i] / base * 100 });
    priceS.setData(pts);
    chart.chart.timeScale().fitContent();
  }

  // Your order from day k fills at day k+1's open (the next close for one-price-a-day history).
  function step() {
    if (!G || G.done) return;
    const { s } = G, i = G.k + 1;
    if (G.pending) {
      const px = s.open[i];
      if (G.pending === 'buy' && G.cash > 0) { G.shares = G.cash * (1 - FEE) / px; G.cash = 0; G.trades.push({ i, side: 'buy' }); }
      if (G.pending === 'sell' && G.shares > 0) { G.cash = G.shares * px * (1 - FEE); G.shares = 0; G.trades.push({ i, side: 'sell' }); }
      G.pending = null;
    }
    G.k = i;
    priceS.update({ time: T(s.t[i]), value: s.close[i] / s.close[G.from] * 100 });
    setMarkers(false);
    chart.chart.timeScale().scrollToRealTime();
    if (G.k >= G.to) finish(); else render();
  }
  function setMarkers(showRobot) {
    const { s } = G, good = css('--good'), bad = css('--bad');
    const m = G.trades.map(t => ({ time: T(s.t[t.i]), position: t.side === 'buy' ? 'belowBar' : 'aboveBar', shape: t.side === 'buy' ? 'arrowUp' : 'arrowDown', color: t.side === 'buy' ? good : bad, text: t.side === 'buy' ? 'You buy' : 'You sell' }));
    if (showRobot) for (const t of G.r.trades) {
      m.push({ time: T(s.t[t.entryIdx]), position: 'belowBar', shape: 'circle', color: css('--bench'), text: 'Robot buys' });
      if (!t.open) m.push({ time: T(s.t[t.exitIdx]), position: 'aboveBar', shape: 'circle', color: css('--bench'), text: 'Robot sells' });
    }
    m.sort((a, b) => a.time - b.time);
    priceS.setMarkers(m);
  }
  const yourMoney = () => G.cash + G.shares * G.s.close[G.k];
  const robotMoney = () => G.r.equity[G.k - G.from];
  const holdMoney = () => 10000 * G.s.close[G.k] / G.s.open[G.from];

  function render() {
    const day = G.k - G.from, total = G.to - G.from;
    $('gDay').textContent = `Day ${day} of ${total}`;
    $('gYou').textContent = fmt.money(yourMoney());
    $('gRobotM').textContent = fmt.money(robotMoney());
    $('gHold').textContent = fmt.money(holdMoney());
    const inMkt = G.shares > 0;
    $('gPos').textContent = G.pending ? (G.pending === 'buy' ? 'Buying at the next price.' : 'Selling at the next price.') : inMkt ? 'You are invested.' : 'You are in cash.';
    // An order can be taken back until the next day fills it.
    $('gBuy').disabled = inMkt; $('gBuy').textContent = G.pending === 'buy' ? 'Cancel the buy' : 'Buy';
    $('gSell').disabled = !inMkt; $('gSell').textContent = G.pending === 'sell' ? 'Cancel the sale' : 'Sell';
    $('gBuy').classList.toggle('primary', !inMkt); $('gSell').classList.toggle('primary', inMkt);
  }

  function finish() {
    stopTimer();
    G.done = true;
    const you = yourMoney(), robot = G.r.metrics.final, hold = holdMoney();
    $('gDay').textContent = 'Finished'; $('gPos').textContent = '';
    $('gYou').textContent = fmt.money(you); $('gRobotM').textContent = fmt.money(robot); $('gHold').textContent = fmt.money(hold);
    const x = stats(); x.played++; if (you > robot) x.beatRobot++; if (you > hold) x.beatHold++; saveStats(x);
    setMarkers(true);
    // Pull back to show the whole stretch.
    chart.chart.timeScale().fitContent();
    const meta = A.metaOf(G.s.sym);
    const what = G.pick.name ? `${G.pick.name}, traded on ${meta ? meta.n : G.s.sym}` : (meta ? meta.n : G.s.sym);
    const best = you >= Math.max(robot, hold), gap = fmt.money(Math.abs(you - Math.max(robot, hold)));
    const verdict = you > robot && you > hold ? 'You beat the robot and just holding.' : you > robot ? 'You beat the robot. Just holding did even better.' : you > hold ? 'You beat just holding. The robot did better.' : 'The robot and just holding both beat you.';
    const none = !G.trades.length ? ' You never bought, so your money sat out the whole stretch.' : '';
    $('gEnd').classList.remove('hidden'); $('gBtns').classList.add('hidden'); $('gKeys').classList.add('hidden');
    $('gEnd').innerHTML = `<h2>${verdict}</h2>
      <p>It was <b>${esc(what)}</b>, from ${fmt.date(G.s.t[G.from])} to ${fmt.date(G.s.t[G.to])}. You finished ${gap} ${best ? 'ahead of' : 'behind'} the better of the other two, with ${G.trades.length} trade${G.trades.length === 1 ? '' : 's'} to the robot's ${G.r.trades.length}.${none} The robot was ${esc(A.shortName(G.robot))}; its trades are the dots on the chart.</p>
      <div class="btns"><button class="btn primary" id="gAgain">Play again</button><button class="btn" id="gBack">Change the challenge</button></div>`;
    $('gEnd').focus({ preventScroll: true });
    $('gAgain').onclick = start;
    $('gBack').onclick = () => { $('gPlay').classList.add('hidden'); $('gSetup').classList.remove('hidden'); };
    $('gBuy').disabled = $('gSell').disabled = true;
    renderStats();
  }

  function stopTimer() { clearInterval(timer); timer = 0; const b = $('gAuto'); if (b) b.textContent = 'Play'; }
  function toggleAuto() {
    if (!G || G.done) return;
    if (timer) { stopTimer(); return; }
    $('gAuto').textContent = 'Pause';
    timer = setInterval(step, 1000 / +$('gSpeed').value);
  }

  function boot() {
    const sel = $('gRobot');
    for (const r of TL.RECIPES) sel.append(new Option(A.shortName(r), r.id));
    sel.value = 'shield';
    $('gStart').onclick = start;
    $('gNext').onclick = step;
    $('gAuto').onclick = toggleAuto;
    $('gSpeed').onchange = () => { if (timer) { stopTimer(); toggleAuto(); } };
    const order = (side) => () => { if (G && !G.done) { G.pending = G.pending === side ? null : side; render(); } };
    $('gBuy').onclick = order('buy');
    $('gSell').onclick = order('sell');
    document.addEventListener('keydown', (e) => {
      if (A.S.tab !== 'game' || !G || G.done || e.target.closest('input,select,textarea')) return;
      if (e.key === 'b' || e.key === 'B') $('gBuy').click();
      else if (e.key === 's' || e.key === 'S') $('gSell').click();
      else if ((e.key === 'ArrowRight' && !e.target.closest('.nav')) || e.key === 'n') step();
      else if (e.key === ' ' && !e.target.closest('button,a')) { e.preventDefault(); toggleAuto(); }
    });
    renderStats();
  }
  if (A.ready) boot(); else document.addEventListener('tl-ready', boot, { once: true });
})();
