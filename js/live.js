/* Live page: Stop everything, forward tests, live watch (pretend account or Alpaca practice account),
 * the Alpaca account panel and the automatic daily bot. */
(function () {
  'use strict';
  const { lineChart, makeChart, fmt, esc, css, T } = window.TLCharts;
  const { h } = window.TLBuilder;
  const A = window.TLApp;
  const $ = (id) => document.getElementById(id);
  const REPO_RAW = 'https://raw.githubusercontent.com/Just-Rice/trading-lab/main/';

  /* ---------- time helpers (New York) ---------- */
  function nyDate(d = new Date()) {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    return p; // YYYY-MM-DD
  }
  const todayDay = () => A.isoToDay(nyDate());
  const clockTime = (d = new Date()) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  function until(iso) {
    const ms = Date.parse(iso) - Date.now();
    if (!(ms > 0)) return 'soon';
    const hrs = Math.floor(ms / 3600000), mins = Math.round((ms % 3600000) / 60000);
    return hrs >= 24 ? `in ${Math.floor(hrs / 24)}d ${hrs % 24}h` : hrs ? `in ${hrs}h ${mins}m` : `in ${mins}m`;
  }

  // Days the New York Stock Exchange is shut, so a holiday never looks like a missed run.
  function holidays(y) {
    const day = (m, d) => Math.floor(Date.UTC(y, m, d) / 864e5), wd = (x) => new Date(x * 864e5).getUTCDay();
    const nth = (m, w, n) => { const f = day(m, 1); return f + (w - wd(f) + 7) % 7 + (n - 1) * 7; };
    const lastMonday = (m) => { const l = day(m + 1, 0); return l - (wd(l) + 6) % 7; };
    const seen = (x) => wd(x) === 6 ? x - 1 : wd(x) === 0 ? x + 1 : x; // Saturday holidays move to Friday, Sunday ones to Monday
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, h0 = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h0 - c % 4) % 7, m = Math.floor((a + 11 * h0 + 22 * l) / 451), q = h0 + l - 7 * m + 114;
    const goodFriday = day(Math.floor(q / 31) - 1, q % 31 + 1) - 2, newYear = day(0, 1);
    return [wd(newYear) === 6 ? null : seen(newYear), nth(0, 1, 3), nth(1, 1, 3), goodFriday, lastMonday(4), seen(day(5, 19)), seen(day(6, 4)), nth(8, 1, 1), nth(10, 4, 4), seen(day(11, 25))];
  }
  function isTradingDay(d) { const x = new Date(d * 864e5), w = x.getUTCDay(); return w > 0 && w < 6 && !holidays(x.getUTCFullYear()).includes(d); }
  function nextTradingDay(d) { do d++; while (!isTradingDay(d)); return d; }

  // The daily robot starts at 15:00 UTC (auto-trade.yml): 11am in New York in summer, 10am in winter.
  const RUN_UTC = 15, RUN_GRACE = 100 * 60000; // GitHub often starts scheduled jobs late
  const runAt = (day) => day * 864e5 + RUN_UTC * 3600000;
  const nyTime = (ms) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(/\s/, '').toLowerCase();
  const weekday = (day) => new Date(day * 864e5).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  function nextRun(now = Date.now()) {
    const today = todayDay(), day = isTradingDay(today) && now < runAt(today) ? today : nextTradingDay(today);
    return { day, text: `${day === today ? 'today' : day === today + 1 ? 'tomorrow' : 'on ' + weekday(day)} at about ${nyTime(runAt(day))} New York time` };
  }
  const shortClock = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/, '').toLowerCase();

  /* ---------- Alpaca keys ---------- */
  const KEYS = 'tradinglab.alpaca';
  let alp = null;
  function loadKeys() {
    try { return JSON.parse(localStorage.getItem(KEYS) || sessionStorage.getItem(KEYS) || 'null'); } catch (e) { return null; }
  }
  function storeKeys(k, remember) {
    try {
      localStorage.removeItem(KEYS); sessionStorage.removeItem(KEYS);
      if (k) (remember ? localStorage : sessionStorage).setItem(KEYS, JSON.stringify(k));
    } catch (e) { /* storage blocked */ }
  }
  function setAlpStatus(text, cls) { const p = $('alpStatus'); p.textContent = text; p.className = 'pill ' + (cls || ''); }

  async function connect(k, quiet) {
    const c = TLAlpaca.client(k.key, k.secret);
    $('alpMsg').textContent = quiet ? '' : 'Checking…';
    try {
      const acct = await c.account();
      alp = c;
      setAlpStatus(`Connected · practice account ${fmt.money(+acct.equity)}`, 'ok');
      $('alpMsg').textContent = '';
      pickDefaultSource();
      $('alpHelp').open = false;
      refreshAccount(); refreshClock();
      if (stop) sellThere();
      return true;
    } catch (e) {
      alp = null;
      setAlpStatus('Not connected', 'bad');
      $('alpMsg').textContent = e.status === 401 || e.status === 403
        ? "Alpaca didn't accept those keys. Check that they are Paper (practice) keys and that the secret was copied in full."
        : `Couldn't reach Alpaca: ${e.message}`;
      return false;
    }
  }
  function initKeys() {
    const k = loadKeys();
    if (k) { $('alpKey').value = k.key; $('alpSecret').value = k.secret; connect(k, true); }
    else $('alpHelp').open = true;
    $('alpConnect').onclick = async () => {
      const k2 = { key: $('alpKey').value.trim(), secret: $('alpSecret').value.trim() };
      if (!k2.key || !k2.secret) { $('alpMsg').textContent = 'Paste both the Key ID and the secret key.'; return; }
      if (await connect(k2)) { storeKeys(k2, $('alpRemember').checked); A.toast('Connected to your Alpaca practice account.'); }
    };
    $('alpForget').onclick = () => {
      const old = loadKeys(), kept = !!(old && localStorage.getItem(KEYS));
      storeKeys(null); alp = null; $('alpKey').value = ''; $('alpSecret').value = ''; setAlpStatus('Not connected');
      $('acctBody').innerHTML = '<p class="hint">Connect Alpaca above to see your practice account.</p>';
      A.toast({ title: 'Your Alpaca keys are gone from this browser.', brief: true, actions: old ? [{ label: 'Undo', run: () => { storeKeys(old, kept); $('alpKey').value = old.key; $('alpSecret').value = old.secret; connect(old, true); } }] : [] });
    };
  }

  /* ---------- Finnhub key (live prices) ---------- */
  const FKEY = 'tradinglab.finnhub';
  let fh = null;
  function setFhStatus(text, cls) { const p = $('fhStatus'); p.textContent = text; p.className = 'pill ' + (cls || ''); }
  async function connectFh(key, quiet) {
    const c = TLFinnhub.client(key);
    $('fhMsg').textContent = quiet ? '' : 'Checking…';
    try {
      const q = await c.quote('SPY');
      if (!q || !q.c) throw new Error('Finnhub returned no price');
      fh = c;
      setFhStatus('Connected', 'ok');
      $('fhMsg').textContent = quiet ? '' : `Working: SPY's latest price is ${fmt.price(q.c)}.`;
      pickDefaultSource(); refreshClock();
      return true;
    } catch (e) {
      fh = null;
      setFhStatus('Not connected', 'bad');
      $('fhMsg').textContent = e.status === 401 || e.status === 403 ? "Finnhub didn't accept that key. Check that it was copied in full." : `Couldn't reach Finnhub: ${e.message}`;
      return false;
    }
  }
  function initFinnhub() {
    let k = null;
    try { k = localStorage.getItem(FKEY) || sessionStorage.getItem(FKEY); } catch (e) { /* storage blocked */ }
    if (k) { $('fhKey').value = k; connectFh(k, true); }
    $('fhSave').onclick = async () => {
      const k2 = $('fhKey').value.trim();
      if (!k2) { $('fhMsg').textContent = 'Paste your Finnhub API key first.'; return; }
      if (await connectFh(k2)) {
        try { localStorage.removeItem(FKEY); sessionStorage.removeItem(FKEY); ($('fhRemember').checked ? localStorage : sessionStorage).setItem(FKEY, k2); } catch (e) { /* storage blocked */ }
        A.toast('Finnhub connected: live prices are ready.');
      }
    };
    $('fhForget').onclick = () => {
      try { localStorage.removeItem(FKEY); sessionStorage.removeItem(FKEY); } catch (e) { /* storage blocked */ }
      fh = null; $('fhKey').value = ''; $('fhMsg').textContent = '';
      setFhStatus('No key yet'); pickDefaultSource();
      A.toast('Finnhub key removed from this browser.');
    };
  }
  // Use Finnhub for prices when it's connected, unless the viewer picked a source themselves.
  function pickDefaultSource() {
    const sel = $('wSrc');
    if (!sel.dataset.touched) sel.value = fh || !alp ? 'finnhub' : 'alpaca';
  }

  /* ---------- market clock ---------- */
  let clock = null;
  async function refreshClock() {
    try {
      if (alp) {
        const c = await alp.clock();
        clock = { is_open: c.is_open, next_open: c.next_open, label: c.is_open ? `Market open · closes ${until(c.next_close)}` : `Market closed · opens ${until(c.next_open)}` };
      } else if (fh) {
        const m = await fh.marketStatus();
        const open = !!m.isOpen && m.session === 'regular';
        clock = { is_open: open, label: open ? 'Market open' : m.holiday ? `Market closed · ${m.holiday}` : m.session === 'pre-market' ? 'Pre-market · opens 9:30am New York time' : m.session === 'post-market' ? 'After hours · market closed' : 'Market closed' };
      } else return;
      const p = $('mktStatus');
      p.className = 'pill ' + (clock.is_open ? 'ok' : '');
      p.textContent = clock.label;
    } catch (e) { /* ignore */ }
  }
  setInterval(refreshClock, 60000);

  /* ---------- 1. forward tests ---------- */
  let fwdCharts = [];
  async function renderForward() {
    const el = $('fwdList'), list = A.S.forward;
    fwdCharts.forEach(c => c.dispose()); fwdCharts = [];
    if (!list.length) {
      el.innerHTML = '';
      el.append(h('div', { class: 'row' }, h('div', { class: 'row-text' }, h('b', {}, 'No forward tests yet'), h('span', { class: 'row-sub' }, 'Start one with Crash shield on the S&P 500, or press "Test it on days that haven\'t happened yet" under any result.')),
        h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => A.attempt(async () => { const x = await A.loadSeries('SPY'), m = A.S.market; A.lockForward({ series: x, strat: TL.clone(A.getStrategy('shield')), capital: m.capital, fee: m.fee, slip: m.slip }); }) }, 'Start one'))));
      renderBotMaker(); return;
    }
    el.innerHTML = '';
    for (const f of list) {
      const box = h('div', { class: 'fwd' });
      el.append(box);
      try { await (f.kind === 'portfolio' ? fillForwardPortfolio(box, f) : fillForward(box, f)); } catch (e) { box.textContent = `${f.name}: ${e.message}`; }
    }
    renderBotMaker();
  }
  async function fillForwardPortfolio(box, f) {
    const U = await A.loadUniverse(A.pfSyms(f.strat)), cal = U.cal;
    const lockIdx = Math.min(cal.n - 1, TL.indexOnOrAfter(cal, f.lockedDay + 1) - 1), days = cal.n - 1 - lockIdx;
    const from = Math.max(TL.WARM, lockIdx - 30);
    const res = TL.backtestPortfolio(U, f.strat, { from, to: cal.n - 1, capital: f.capital, fee: f.fee, slip: f.slip });
    const eq = res.equity, eqLock = eq[lockIdx - from], ret = (eq[cal.n - 1 - from] / eqLock - 1) * 100;
    const spy = U.series.SPY, bh = (spy.close[U.idx.SPY[cal.n - 1]] / spy.close[U.idx.SPY[lockIdx]] - 1) * 100;
    const now = TL.decidePortfolio(U, f.strat).weights;
    const holds = Object.entries(now).filter(([, v]) => v > 0.0001).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k === 'cash' ? 'Cash' : k} ${(v * 100).toFixed(0)}%`).join(', ');
    const nm = h('input', { class: 'name', value: f.name, 'aria-label': 'Forward test name' });
    nm.onchange = () => { f.name = nm.value; A.persist(); renderBotMaker(); };
    box.append(h('div', { class: 'fwd-head' }, nm, h('span', { class: 'muted' }, `Portfolio · since ${fmt.date(f.lockedDay)}`)));
    const stats = h('div', { class: 'fwd-stats' });
    stats.innerHTML = (days ? `<div>Trading days so far<b>${days}</b></div>
      <div>Portfolio<b class="${fmt.signClass(ret)}">${fmt.pct(ret, 2)}</b></div>
      <div>S&amp;P 500<b class="${fmt.signClass(bh)}">${fmt.pct(bh, 2)}</b></div>` : `<div>Status<b>Waiting for the first new trading day</b></div>`) +
      `<div style="grid-column:span 2">Holds now<b>${esc(holds)}</b></div>`;
    box.append(stats);
    if (days >= 2) {
      const leg = h('div', { class: 'legend' }), ch = h('div', { class: 'chart chart-sm' });
      box.append(leg, ch);
      const lc = lineChart(ch, leg); fwdCharts.push(lc);
      const a = [], b = [];
      for (let i = lockIdx; i < cal.n; i++) { a.push({ time: T(cal.t[i]), value: eq[i - from] / eqLock * f.capital }); b.push({ time: T(cal.t[i]), value: spy.close[U.idx.SPY[i]] / spy.close[U.idx.SPY[lockIdx]] * f.capital }); }
      lc.set([{ label: 'Portfolio', pts: a, color: '--ink', width: 3 }, { label: 'S&P 500 only', pts: b, color: '--bench' }], { log: false });
    }
    box.append(h('div', { class: 'btns', style: 'margin-top:10px' },
      h('button', { class: 'btn', onclick: () => A.remove('forward', f.id) }, 'Delete')));
  }
  async function fillForward(box, f) {
    const s = await A.loadSeries(f.sym);
    const lockIdx = Math.min(s.n - 1, TL.indexOnOrAfter(s, f.lockedDay + 1) - 1); // last bar on or before the lock
    const days = s.n - 1 - lockIdx;
    const res = TL.backtest(s, f.strat, { from: 1, to: s.n - 1, capital: f.capital, fee: f.fee, slip: f.slip });
    const eq = res.equity, off = res.from;
    const eqLock = eq[lockIdx - off], eqNow = eq[s.n - 1 - off];
    const ret = (eqNow / eqLock - 1) * 100, bh = (s.close[s.n - 1] / s.close[lockIdx] - 1) * 100;
    const recent = res.trades.filter(t => t.entryIdx > lockIdx || (!t.open && t.exitIdx > lockIdx));
    const pos = res.openPos;
    const decision = TL.decide(s, f.strat, pos ? { entryIdx: pos.entryIdx, entryPrice: pos.entryPrice, peakHigh: pos.peakHigh, peakClose: pos.peakClose } : null);
    const nm = h('input', { class: 'name', value: f.name, 'aria-label': 'Forward test name' });
    nm.onchange = () => { f.name = nm.value; A.persist(); renderBotMaker(); };
    const plan = decision.action === 'buy' ? '<b class="up">Buy</b> at the next open' : decision.action === 'sell' ? `<b class="down">Sell</b> at the next open (${esc(decision.why)})` : pos ? 'Keep holding' : 'Stay in cash';
    box.append(h('div', { class: 'fwd-head' }, nm, h('span', { class: 'muted' }, `${f.sym} · since ${fmt.date(f.lockedDay)}`)));
    const stats = h('div', { class: 'fwd-stats' });
    stats.innerHTML = days ? `
      <div>Trading days so far<b>${days}</b></div>
      <div>Robot<b class="${fmt.signClass(ret)}">${fmt.pct(ret, 2)}</b></div>
      <div>Just holding<b class="${fmt.signClass(bh)}">${fmt.pct(bh, 2)}</b></div>
      <div>Trades<b>${recent.length}</b></div>
      <div>Right now<b>${pos ? 'Holding' : 'In cash'}</b></div>
      <div>Next move<b>${plan}</b></div>` : `
      <div>Status<b>Waiting for the first new trading day</b></div>
      <div>Right now<b>${pos ? 'Holding' : 'In cash'}</b></div>
      <div>Next move<b>${plan}</b></div>`;
    box.append(stats);
    if (days >= 2) {
      const leg = h('div', { class: 'legend' }), ch = h('div', { class: 'chart chart-sm' });
      box.append(leg, ch);
      const lc = lineChart(ch, leg); fwdCharts.push(lc);
      const robot = [], hold = [];
      for (let i = lockIdx; i < s.n; i++) {
        robot.push({ time: T(s.t[i]), value: eq[i - off] / eqLock * f.capital });
        hold.push({ time: T(s.t[i]), value: s.close[i] / s.close[lockIdx] * f.capital });
      }
      lc.set([{ label: 'Robot', pts: robot, color: '--ink', width: 3 }, { label: 'Just holding', pts: hold, color: '--bench' }], { log: false });
    }
    if (recent.length) {
      const d = h('details', { class: 'trades' }, h('summary', {}, `Trades (${recent.length})`));
      const w = h('div', { class: 'tbl-wrap' });
      w.innerHTML = `<table class="data"><thead><tr><th class="l">Bought</th><th>Price</th><th class="l">Sold</th><th>Price</th><th>Result</th></tr></thead><tbody>${recent.map(t => `<tr><td class="l">${fmt.date(s.t[t.entryIdx])}</td><td>${fmt.price(t.entryPrice)}</td><td class="l">${t.open ? 'still holding' : fmt.date(s.t[t.exitIdx])}</td><td>${fmt.price(t.exitPrice)}</td><td class="${fmt.signClass(t.ret)}">${fmt.pct(t.ret)}</td></tr>`).join('')}</tbody></table>`;
      d.append(w); box.append(d);
    }
    box.append(h('div', { class: 'btns', style: 'margin-top:10px' },
      h('button', { class: 'btn', onclick: () => { $('wAlgo').value = 'f:' + f.id; $('wAlgo').dispatchEvent(new Event('change')); $('watchCard').scrollIntoView({ behavior: 'smooth' }); } }, 'Watch live'),
      h('button', { class: 'btn', onclick: () => A.remove('forward', f.id) }, 'Delete')));
  }

  /* ---------- 2 & 3. live watch ---------- */
  const WKEY = 'tradinglab.watch';
  let acct = loadAcct();
  function loadAcct() {
    try { const a = JSON.parse(localStorage.getItem(WKEY) || 'null'); if (a) return a; } catch (e) { /* ignore */ }
    return freshAcct();
  }
  function freshAcct() { const b = watchBudget(); return { cash: b, start: b, shares: 0, sym: null, pos: null, trades: [], acted: {} }; }

  // The most live watch puts into one purchase (and the pretend account's starting money).
  const BKEY = 'tradinglab.watchBudget';
  function watchBudget() {
    const el = $('wBudget'), v = el && +el.value;
    return v > 0 ? v : 10000;
  }
  function initWatchBudget() {
    let v = null;
    try { v = +localStorage.getItem(BKEY); } catch (e) { /* storage blocked */ }
    $('wBudget').value = v > 0 ? v : 10000;
    $('wBudget').addEventListener('change', () => {
      const x = Math.max(1, Math.round(+$('wBudget').value || 10000));
      $('wBudget').value = x;
      try { localStorage.setItem(BKEY, String(x)); } catch (e) { /* storage blocked */ }
      if (W) { log(`Budget changed to <b>${fmt.money(x)}</b>. It applies from the next purchase.`); renderWatchAccount(); }
    });
  }
  function saveAcct() {
    const today = nyDate();
    for (const k of Object.keys(acct.acted)) if (!k.startsWith(today)) delete acct.acted[k];
    try { localStorage.setItem(WKEY, JSON.stringify(acct)); } catch (e) { /* ignore */ }
  }

  function fillAlgoSelect() {
    const sel = $('wAlgo'), cur = sel.value;
    sel.innerHTML = '';
    const singles = A.S.forward.filter(f => f.kind !== 'portfolio');
    if (singles.length) { const g = h('optgroup', { label: 'Forward tests (frozen settings)' }); singles.forEach(f => g.append(h('option', { value: 'f:' + f.id }, `${f.name}`))); sel.append(g); }
    const g2 = h('optgroup', { label: 'Strategies' });
    g2.append(h('option', { value: 'e' }, `Build your own: ${A.S.edit.strat ? A.S.edit.strat.name : 'current'}`));
    A.allStrategies().forEach(s => g2.append(h('option', { value: 's:' + s.id }, s.name)));
    sel.append(g2);
    if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
  }
  function fillSymSelect() {
    const sel = $('wSym');
    sel.innerHTML = '';
    A.manifest.tickers.forEach(t => sel.append(h('option', { value: t.s }, `${t.s}: ${t.n}`)));
    sel.value = A.S.market.sym;
  }
  function chosenAlgo() {
    const v = $('wAlgo').value;
    if (v.startsWith('f:')) { const f = A.S.forward.find(x => x.id === v.slice(2)); return f && { strat: f.strat, sym: f.sym, name: f.name }; }
    if (v === 'e') return { strat: A.S.edit.strat, name: A.S.edit.strat.name };
    const s = A.getStrategy(v.slice(2));
    return s && { strat: s, name: s.name };
  }

  let W = null; // the running watch
  function log(text, cls = '') {
    if ((cls === 'buy' || cls === 'sell') && $('ntfyWatch').checked) sendAlert('Live watch', text.replace(/<[^>]+>/g, ''));
    const li = h('li', { class: cls }, h('time', {}, clockTime()), h('span', {}));
    li.lastChild.innerHTML = text;
    $('wLog').prepend(li);
    while ($('wLog').children.length > 200) $('wLog').lastChild.remove();
  }

  // One shape for both price sources: latest price, today's bar and the previous close.
  async function snapshot(src, sym) {
    if (src === 'finnhub') {
      const q = await fh.quote(sym);
      if (!q || !q.t) throw new Error(`Finnhub has no price for ${sym}`);
      const ms = q.t * 1000;
      return { last: q.c, lastTime: ms, prevClose: q.pc, dayBar: { day: A.isoToDay(nyDate(new Date(ms))), o: q.o, h: q.h, l: q.l, c: q.c, v: 0 } };
    }
    const s2 = await alp.snapshot(sym), db = s2.dailyBar, lt = s2.latestTrade;
    return {
      last: lt ? lt.p : db && db.c, lastTime: lt ? Date.parse(lt.t) : 0, prevClose: s2.prevDailyBar ? s2.prevDailyBar.c : null,
      dayBar: db ? { day: A.isoToDay(nyDate(new Date(db.t))), o: db.o, h: db.h, l: db.l, c: db.c, v: db.v } : null,
    };
  }
  function prevWeekday(day) { let d = day - 1; while ([0, 6].includes(new Date(d * 86400000).getUTCDay())) d--; return d; }

  // Days between the nightly price file and now. Alpaca has daily bars; Finnhub's free
  // plan only has today's bar and the previous close, which covers the usual one-day gap.
  async function gapBars(src, sym, lastDay, snap, open) {
    const today = todayDay(), gap = [], db = snap.dayBar;
    if (src === 'alpaca') {
      const bars = await alp.dailyBars(sym, TL.dayToISO(lastDay + 1));
      for (const b of (bars && bars.bars) || []) {
        const d = A.isoToDay(b.t.slice(0, 10));
        if (d > lastDay && d < today) gap.push({ t: d, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      }
    } else if (db && db.day > lastDay) {
      const before = prevWeekday(db.day);
      if (before > lastDay && snap.prevClose) gap.push({ t: before, o: snap.prevClose, h: snap.prevClose, l: snap.prevClose, c: snap.prevClose, v: 0, approx: true });
    }
    // A finished day that the nightly file hasn't picked up yet
    if (db && db.day > lastDay && !(open && db.day === today) && !gap.some(g => g.t === db.day)) gap.push({ t: db.day, o: db.o, h: db.h, l: db.l, c: db.c, v: db.v || 0 });
    return gap.sort((x, y) => x.t - y.t);
  }

  function showCard(id) { $(id).open = true; $(id).scrollIntoView({ behavior: 'smooth', block: 'center' }); }

  async function startWatch() {
    const algo = chosenAlgo();
    if (!algo) { A.toast('Pick an algorithm.'); return; }
    const sym = $('wSym').value, dest = $('wDest').value, src = $('wSrc').value;
    if (src === 'finnhub' && !fh) { A.toast('Add your Finnhub key first, under Connect accounts.'); showCard('fhCard'); return; }
    if (src === 'alpaca' && !alp) { A.toast('Connect your Alpaca practice key first, or choose Finnhub for live prices.'); showCard('alpacaCard'); return; }
    if (dest === 'alpaca' && !alp) { A.toast('Sending orders to Alpaca needs your Alpaca practice key.'); showCard('alpacaCard'); return; }
    const meta = A.metaOf(sym);
    if (meta && meta.closeOnly) { A.toast('That is a long-history research series with no live prices. Pick a real stock or fund.'); return; }
    stopWatch(true);
    const strat = TL.clone(algo.strat);
    $('wStart').disabled = true;
    try {
      const hist = await A.loadSeries(sym);
      const lastDay = hist.t[hist.n - 1];
      await refreshClock();
      const open = !!(clock && clock.is_open);
      const snap = await snapshot(src, sym);
      const gap = await gapBars(src, sym, lastDay, snap, open);
      const base = gap.length ? TL.extendSeries(hist, gap) : hist;
      const today = todayDay(), db = snap.dayBar;
      let bar = null;
      if (open) bar = db && db.day === today
        ? { t: today, o: db.o, h: Math.max(db.h, snap.last), l: Math.min(db.l, snap.last), c: snap.last, v: db.v }
        : { t: today, o: snap.last, h: snap.last, l: snap.last, c: snap.last, v: 0 };
      W = {
        sym, dest, src, strat, name: algo.name, base, bar, last: snap.last,
        lastTime: snap.lastTime ? new Date(snap.lastTime) : null,
        prevClose: open ? base.close[base.n - 1] : (snap.prevClose || base.close[Math.max(0, base.n - 2)]),
        busy: false, stream: null, timers: [],
      };
      $('wBody').classList.remove('hidden');
      $('wQSym').textContent = sym;
      setupWatchChart();
      log(`Started watching <b>${esc(sym)}</b> with <b>${esc(algo.name)}</b>. Live prices from <b>${src === 'finnhub' ? 'Finnhub' : 'Alpaca'}</b>; orders go to ${dest === 'alpaca' ? 'your <b>Alpaca practice account</b>' : 'the <b>pretend account</b> in this browser'}.`);
      if (!open) log(`The market is closed, so the robot won't trade. It shows what it would do based on the latest prices. ${clock && clock.next_open ? 'Opens ' + until(clock.next_open) + '.' : ''}`);
      if (gap.length) log(`Added ${gap.length} recent day${gap.length > 1 ? 's' : ''} that the nightly price file doesn't have yet${gap.some(g => g.approx) ? ' (one of them from its closing price only)' : ''}.`);
      if (JSON.stringify(strat).includes('"volRatio"') && src === 'finnhub') log('Note: this algorithm uses a volume rule, and Finnhub quotes don\'t include today\'s volume, so that rule may not trigger live.', 'err');
      if (dest === 'alpaca') await syncAlpacaPos();
      evaluate();
      if (open) {
        const status = (msg, ok) => log(esc(msg), ok ? '' : 'err');
        W.stream = src === 'finnhub' ? TLFinnhub.stream(fh.key, sym, onTrade, status) : TLAlpaca.stream(alp.key, alp.secret, sym, onTrade, status);
        W.timers.push(setInterval(pollPrice, src === 'finnhub' ? 10000 : 8000));
      } else W.timers.push(setInterval(pollPrice, 60000));
      if (dest === 'alpaca') W.timers.push(setInterval(() => { syncAlpacaPos(); refreshAccount(); }, 20000));
      W.timers.push(setInterval(evaluate, 2000));
      $('wStop').disabled = false;
    } catch (e) {
      log('Could not start: ' + esc(e.message), 'err');
      A.toast({ title: "Live watch didn't start.", body: e.message, actions: [{ label: 'Try again', run: startWatch }] });
      W = null;
    } finally { $('wStart').disabled = false; }
  }
  function stopWatch(silent) {
    if (!W) return;
    if (W.stream) W.stream.close();
    W.timers.forEach(clearInterval);
    if (!silent) log('Stopped watching.');
    W = null;
    $('wStop').disabled = true;
  }

  function onTrade(tr) {
    if (!W) return;
    const p = tr.price;
    W.last = p; W.lastTime = new Date(tr.time);
    if (!W.bar) W.bar = { t: todayDay(), o: p, h: p, l: p, c: p, v: 0 };
    W.bar.c = p; if (p > W.bar.h) W.bar.h = p; if (p < W.bar.l) W.bar.l = p;
    W.dirty = true;
  }
  async function pollPrice() {
    if (!W) return;
    const open = !!(clock && clock.is_open);
    try {
      const snap = await snapshot(W.src, W.sym);
      if (open && snap.lastTime && (!W.lastTime || snap.lastTime > W.lastTime.getTime())) onTrade({ price: snap.last, time: snap.lastTime });
      if (W.bar && snap.dayBar && snap.dayBar.day === W.bar.t) { W.bar.h = Math.max(W.bar.h, snap.dayBar.h); W.bar.l = Math.min(W.bar.l, snap.dayBar.l); W.bar.o = snap.dayBar.o; }
    } catch (e) { /* try again next time */ }
  }

  let wChart = null, wSeries = null;
  function setupWatchChart() {
    if (!wChart) {
      wChart = makeChart($('wChart'), () => { if (wSeries) wSeries.applyOptions({ upColor: css('--bench'), downColor: css('--ink-2'), wickUpColor: css('--bench'), wickDownColor: css('--ink-2') }); });
      wSeries = wChart.chart.addCandlestickSeries({ upColor: css('--bench'), downColor: css('--ink-2'), borderVisible: false, wickUpColor: css('--bench'), wickDownColor: css('--ink-2'), priceLineVisible: true });
    }
    const b = W.base, from = Math.max(0, b.n - 180), data = [];
    for (let i = from; i < b.n; i++) data.push({ time: T(b.t[i]), open: b.open[i], high: b.high[i], low: b.low[i], close: b.close[i] });
    if (W.bar) data.push({ time: T(W.bar.t), open: W.bar.o, high: W.bar.h, low: W.bar.l, close: W.bar.c });
    wSeries.setData(data);
    wChart.chart.timeScale().fitContent();
    $('wLegend').innerHTML = `<span class="li"><i class="sw" style="color:${css('--ink-2')}"></i>${esc(W.sym)} daily prices, last 6 months${W.bar ? ' + today so far' : ''}</span>`;
  }

  function currentPosition() {
    if (!W) return null;
    // The saved entry itself, so the highs that evaluate() records stick (the trailing stop needs them).
    if (W.dest === 'alpaca') return W.alpPos || null;
    if (acct.shares > 0 && acct.sym === W.sym) return acct.pos;
    return null;
  }

  function evaluate() {
    if (!W) return;
    const series = W.bar ? TL.extendSeries(W.base, [W.bar]) : W.base;
    const pos = currentPosition();
    if (pos) { pos.peakHigh = Math.max(pos.peakHigh, W.last); pos.peakClose = Math.max(pos.peakClose, W.last); }
    const d = TL.decide(series, W.strat, pos);
    W.dirty = false;
    // quote
    const chg = (W.last / W.prevClose - 1) * 100;
    $('wQPx').textContent = fmt.price(W.last);
    $('wQChg').innerHTML = `<span class="${fmt.signClass(chg)}">${fmt.pct(chg, 2)}</span> <span class="muted">vs last close</span>`;
    $('wQTime').textContent = clock && clock.is_open
      ? (W.lastTime ? 'last trade ' + clockTime(W.lastTime) : '')
      : 'market closed' + (W.lastTime ? ' · price from ' + W.lastTime.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
    if (W.bar && wSeries) wSeries.update({ time: T(W.bar.t), open: W.bar.o, high: W.bar.h, low: W.bar.l, close: W.bar.c });
    // decision + rule checklist
    const open = clock && clock.is_open;
    const txt = { buy: 'Buy', sell: 'Sell', hold: pos ? 'Hold' : 'Wait' }[d.action];
    $('wDecision').innerHTML = `<div class="muted">${open ? 'The robot says, right now' : 'If the market closed at this price'}</div>
      <div class="big ${d.action}">${txt}</div><p>${d.action === 'buy' ? 'The buy rules are all met.' : d.action === 'sell' ? 'Reason: ' + esc(d.why) + '.' : pos ? 'Holding; no sell signal.' : 'Not every buy rule is met yet.'}</p>`;
    const line = (c) => `<li class="${c.ok ? 'ok' : ''}"><span class="mark">${c.ok ? '✓' : '·'}</span><span>${esc(c.text)}<span class="vals">${fmtVal(c.a)} vs ${fmtVal(c.b)}</span></span></li>`;
    $('wChecks').innerHTML = `<ul class="checks"><li class="grp">Buy when ${W.strat.buy.mode === 'any' ? 'any' : 'all'}</li>${d.buy.map(line).join('')}<li class="grp">Sell when ${W.strat.sell.mode === 'any' ? 'any' : 'all'}</li>${d.sell.map(line).join('') || '<li class="muted">No sell rules</li>'}</ul>`;
    renderWatchAccount();
    if (open) act(d);
  }
  const fmtVal = (x) => Number.isFinite(x) ? (Math.abs(x) >= 1000 ? x.toFixed(0) : x.toFixed(2)) : '–';

  async function act(d) {
    if (!W || W.busy) return;
    const key = nyDate() + ':' + W.sym + ':' + W.dest, done = (acct.acted[key] = acct.acted[key] || {});
    const pos = currentPosition();
    if (d.action === 'buy' && !pos && !done.buy) {
      if (W.dest === 'local' && acct.shares > 0 && acct.sym !== W.sym) return;
      done.buy = true; saveAcct();
      await (W.dest === 'alpaca' ? alpacaBuy(d) : localBuy(d));
    } else if (d.action === 'sell' && pos && !done.sell) {
      done.sell = true; saveAcct();
      await (W.dest === 'alpaca' ? alpacaSell(d) : localSell(d));
    }
  }

  function localBuy(d) {
    const fee = A.S.market.fee / 100, slip = A.S.market.slip / 100, px = W.last * (1 + slip);
    const cost = Math.min(acct.cash, watchBudget()) * d.risk.size;
    acct.shares = cost * (1 - fee) / px; acct.cash -= cost; acct.sym = W.sym;
    acct.pos = { entryDay: todayDay(), entryPrice: px, peakHigh: px, peakClose: px };
    acct.trades.unshift({ side: 'buy', sym: W.sym, px, shares: acct.shares, time: new Date().toISOString() });
    saveAcct();
    log(`<b>Bought</b> ${acct.shares.toFixed(3)} ${esc(W.sym)} at ${fmt.price(px)} (pretend account).`, 'buy');
  }
  function localSell(d) {
    const fee = A.S.market.fee / 100, slip = A.S.market.slip / 100, px = W.last * (1 - slip);
    const got = acct.shares * px * (1 - fee), ret = (px / acct.pos.entryPrice - 1) * 100;
    acct.cash += got;
    acct.trades.unshift({ side: 'sell', sym: W.sym, px, shares: acct.shares, why: d.why, ret, time: new Date().toISOString() });
    acct.shares = 0; acct.pos = null; acct.sym = null;
    saveAcct();
    log(`<b>Sold</b> ${esc(W.sym)} at ${fmt.price(px)} (${esc(d.why)}), ${fmt.pct(ret)} on the trade (pretend account).`, 'sell');
  }

  // Alpaca position, plus the entry details this browser remembers for it.
  const EKEY = 'tradinglab.alpEntries';
  const entries = () => { try { return JSON.parse(localStorage.getItem(EKEY) || '{}'); } catch (e) { return {}; } };
  const saveEntries = (x) => { try { localStorage.setItem(EKEY, JSON.stringify(x)); } catch (e) { /* ignore */ } };
  async function syncAlpacaPos() {
    if (!W || !alp) return;
    try {
      const p = await alp.position(W.sym), all = entries();
      if (!p) { if (W.alpPos && !W.justSold) log(`Alpaca shows no ${esc(W.sym)} position now (a stop-loss or take-profit order may have filled).`); W.justSold = false; W.alpPos = null; delete all[W.sym]; }
      else {
        const e = all[W.sym] || { entryDay: todayDay(), entryPrice: +p.avg_entry_price, peakHigh: +p.avg_entry_price, peakClose: +p.avg_entry_price };
        if (W.alpPos) { e.peakHigh = Math.max(e.peakHigh, W.alpPos.peakHigh || 0); e.peakClose = Math.max(e.peakClose, W.alpPos.peakClose || 0); }
        e.qty = +p.qty; e.entryPrice = +p.avg_entry_price; all[W.sym] = e; W.alpPos = e;
      }
      saveEntries(all);
    } catch (e) { log('Alpaca: ' + esc(e.message), 'err'); }
  }
  async function alpacaBuy(d) {
    W.busy = true;
    try {
      const a = await alp.account();
      const budget = Math.min(watchBudget() * d.risk.size, +a.cash);
      const qty = Math.floor(budget / W.last);
      if (qty < 1) { log(`Wanted to buy, but ${fmt.money(budget)} isn't enough for one share of ${esc(W.sym)}.`, 'err'); return; }
      const o = await TLAlpaca.buy(alp, W.sym, qty, W.last, d.risk);
      const all = entries(); all[W.sym] = { entryDay: todayDay(), entryPrice: W.last, peakHigh: W.last, peakClose: W.last, qty }; saveEntries(all);
      log(`<b>Sent buy order</b> to Alpaca: ${qty} ${esc(W.sym)} at market (~${fmt.price(W.last)})${o.order_class && o.order_class !== 'simple' ? ', with stop-loss/take-profit orders attached' : ''}.`, 'buy');
      setTimeout(() => { syncAlpacaPos(); refreshAccount(); }, 2500);
    } catch (e) { log('Alpaca refused the buy: ' + esc(e.message), 'err'); }
    finally { W && (W.busy = false); }
  }
  async function alpacaSell(d) {
    W.busy = true;
    try {
      await TLAlpaca.sellAll(alp, W.sym);
      W.justSold = true;
      log(`<b>Sent sell order</b> to Alpaca for all ${esc(W.sym)} (${esc(d.why)}).`, 'sell');
      setTimeout(() => { syncAlpacaPos(); refreshAccount(); }, 2500);
    } catch (e) { log('Alpaca refused the sell: ' + esc(e.message), 'err'); }
    finally { W && (W.busy = false); }
  }

  function renderWatchAccount() {
    const el = $('wAccount');
    if (!W) return;
    if (W.dest === 'alpaca') {
      const cap = `<p class="hint">Budget: the robot puts up to <b>${fmt.money(watchBudget())}</b> of your Alpaca practice money into each purchase.</p>`;
      el.innerHTML = cap + (W.alpPos ? `<div class="kv-grid"><div>Alpaca position<b>${W.alpPos.qty} sh</b></div><div>Bought at<b>${fmt.price(W.alpPos.entryPrice)}</b></div><div>Now<b class="${fmt.signClass(W.last - W.alpPos.entryPrice)}">${fmt.pct((W.last / W.alpPos.entryPrice - 1) * 100)}</b></div></div>` : `<p class="hint">No ${esc(W.sym)} position in your Alpaca practice account.</p>`);
      return;
    }
    const val = acct.cash + (acct.shares > 0 ? acct.shares * (acct.sym === W.sym ? W.last : acct.pos.entryPrice) : 0);
    el.innerHTML = `<div class="kv-grid"><div>Pretend account<b>${fmt.money(val)}</b></div><div>Cash<b>${fmt.money(acct.cash)}</b></div>
      <div>Holding<b>${acct.shares > 0 ? acct.shares.toFixed(2) + ' ' + esc(acct.sym) : 'nothing'}</b></div>
      <div>Since start<b class="${fmt.signClass(val - acct.start)}">${fmt.pct((val / acct.start - 1) * 100, 2)}</b></div></div>
      <p class="hint">Started with ${fmt.money(acct.start)}. Each purchase uses up to ${fmt.money(watchBudget())}${acct.start !== watchBudget() ? ' (press Reset pretend account to start over with your new budget)' : ''}.</p>
      ${acct.shares > 0 && acct.sym !== W.sym ? `<p class="warnline">The pretend account is holding ${esc(acct.sym)}, so it won't buy ${esc(W.sym)}. Watch ${esc(acct.sym)} or reset the account.</p>` : ''}`;
  }

  /* ---------- Alpaca account panel ---------- */
  async function refreshAccount() {
    const el = $('acctBody');
    if (!alp) return;
    try {
      const [a, pos, ord] = await Promise.all([alp.account(), alp.positions(), alp.orders('all', 15)]);
      const chg = +a.equity - +a.last_equity;
      el.innerHTML = `<div class="kv-grid">
        <div>Total value<b>${fmt.money(+a.equity)}</b></div>
        <div>Today<b class="${fmt.signClass(chg)}">${chg >= 0 ? '+' : '−'}${fmt.money(Math.abs(chg))}</b></div>
        <div>Cash<b>${fmt.money(+a.cash)}</b></div>
        <div>Buying power<b>${fmt.money(+a.buying_power)}</b></div></div>
        <h3 class="sub">Positions</h3><div id="acctPos"></div>
        <h3 class="sub">Recent orders</h3>
        ${ord.length ? `<div class="tbl-wrap"><table class="data"><thead><tr><th class="l">When</th><th class="l">Stock</th><th class="l">Side</th><th>Qty</th><th class="l">Type</th><th class="l">Status</th><th>Filled at</th></tr></thead><tbody>${ord.map(o => `<tr><td class="l">${new Date(o.submitted_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td class="l">${esc(o.symbol)}</td><td class="l ${o.side === 'buy' ? 'up' : 'down'}">${o.side}</td><td>${o.qty || '–'}</td><td class="l">${esc(o.type)}${o.order_class && o.order_class !== 'simple' ? ' · ' + esc(o.order_class) : ''}</td><td class="l">${esc(o.status.replace(/_/g, ' '))}</td><td>${o.filled_avg_price ? fmt.price(+o.filled_avg_price) : '–'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">No orders yet.</p>'}`;
      const pe = $('acctPos');
      if (!pos.length) pe.innerHTML = '<p class="hint">No positions.</p>';
      else {
        const w = h('div', { class: 'tbl-wrap' }), t = h('table', { class: 'data' });
        t.innerHTML = '<thead><tr><th class="l">Stock</th><th>Shares</th><th>Bought at</th><th>Now</th><th>Value</th><th>Gain</th><th></th></tr></thead>';
        const tb = h('tbody');
        for (const p of pos) {
          const tr = h('tr');
          tr.innerHTML = `<td class="l">${esc(p.symbol)}</td><td>${p.qty}</td><td>${fmt.price(+p.avg_entry_price)}</td><td>${fmt.price(+p.current_price)}</td><td>${fmt.money(+p.market_value)}</td><td class="${fmt.signClass(+p.unrealized_pl)}">${fmt.pct(+p.unrealized_plpc * 100)}</td>`;
          const td = h('td');
          td.append(A.confirmBtn('Sell all', 'Sure?', async () => { try { await TLAlpaca.sellAll(alp, p.symbol); A.toast(`Sell order sent for ${p.symbol}.`); setTimeout(refreshAccount, 2000); } catch (e) { A.toast('Alpaca: ' + e.message); } }, 'btn'));
          tr.append(td); tb.append(tr);
        }
        t.append(tb); w.append(t); pe.innerHTML = ''; pe.append(w);
      }
      setAlpStatus(`Connected · practice account ${fmt.money(+a.equity)}`, 'ok');
    } catch (e) { el.innerHTML = `<p class="hint">Couldn't load the account: ${esc(e.message)}</p>`; }
  }

  /* ---------- 4. automatic daily bot ---------- */
  async function fetchRepoJSON(path) {
    try { const r = await fetch(REPO_RAW + path + '?t=' + Date.now()); if (r.ok) return await r.json(); } catch (e) { /* fall back */ }
    try { const r = await fetch(path + '?t=' + Date.now()); if (r.ok) return await r.json(); } catch (e) { /* none */ }
    return null;
  }
  // A bot's budget: a dollar amount, or a share of the account. Older settings used "allocation" (%).
  function budgetOf(bot) {
    if (bot.budget != null) return { amount: +bot.budget, unit: bot.budgetType === 'pct' ? 'pct' : 'usd' };
    return { amount: +bot.allocation || 0, unit: 'pct' };
  }
  const budgetText = (bot) => { const b = budgetOf(bot); return b.unit === 'pct' ? `up to ${b.amount}% of the account` : `up to ${fmt.money(b.amount)}`; };
  const botWhat = (x) => x.type === 'portfolio' ? `portfolio of ${x.strategy.assets.join(', ')}` : x.sym;
  function budgetField(bot) {
    const b = bot ? budgetOf(bot) : { amount: 5000, unit: 'usd' };
    const amount = h('input', { type: 'number', min: 1, step: 'any', value: b.amount, 'aria-label': 'Budget amount', style: 'width:110px' });
    const unit = h('select', { 'aria-label': 'Budget unit' }, h('option', { value: 'usd' }, 'dollars'), h('option', { value: 'pct' }, '% of the account'));
    unit.value = b.unit;
    return { el: h('span', { class: 'btns', style: 'gap:6px' }, h('span', { class: 'muted' }, 'budget up to'), amount, unit), get: () => ({ budget: +amount.value, budgetType: unit.value }) };
  }
  // Check budgets add up, then write the settings for live/bot.json.
  async function botSettingsOut(outEl, copyEl, bots, enabled) {
    if (bots.some(x => !(x.budget > 0))) { A.toast('Every budget needs to be more than zero.'); return; }
    if (bots.some(x => (x.type === 'portfolio' ? [...x.strategy.assets, x.strategy.safe] : [x.sym]).some(y => /^(USMKT|USMKT2X|USTB)$/.test(y)))) { A.toast('The "since 1926" series are research data and can\'t be traded. Use the real funds (like SPY, SSO, BIL) for the daily bot.'); return; }
    const pfs = bots.filter(x => x.type === 'portfolio');
    if (pfs.length > 1) { A.toast('Use at most one portfolio bot: two portfolios would fight over the same funds.'); return; }
    const pfFunds = pfs.length ? [...pfs[0].strategy.assets, ...(pfs[0].strategy.safe && pfs[0].strategy.safe !== 'cash' ? [pfs[0].strategy.safe] : [])] : [];
    const syms = bots.filter(x => x.type !== 'portfolio').map(x => x.sym);
    if (new Set(syms).size !== syms.length) { A.toast('Each bot needs a different stock: two bots on one stock would fight over it.'); return; }
    const clash = syms.find(x => pfFunds.includes(x));
    if (clash) { A.toast(`${clash} is in both a stock bot and the portfolio bot. Pick one, so they don't fight over it.`); return; }
    const pct = bots.filter(x => x.budgetType === 'pct').reduce((t, x) => t + x.budget, 0);
    if (pct > 100) { A.toast(`The % budgets add up to ${pct}%. Keep the total at 100% or less.`); return; }
    const usd = bots.filter(x => x.budgetType === 'usd').reduce((t, x) => t + x.budget, 0);
    let warn = '';
    if (usd && alp) {
      try { const acctNow = await alp.account(); if (usd > +acctNow.equity) warn = `Heads up: the dollar budgets add up to ${fmt.money(usd)}, more than the ${fmt.money(+acctNow.equity)} in your Alpaca practice account. A bot that runs out of cash skips the purchase.`; } catch (e) { /* not important */ }
    }
    const cfg = { enabled, note: 'Made in the Trading Lab. Set enabled to false to pause the bot. Each budget is the most that bot puts into one purchase, in dollars (usd) or as a percent of the account (pct).', bots };
    outEl.value = JSON.stringify(cfg, null, 2);
    outEl.classList.remove('hidden'); copyEl.classList.remove('hidden');
    if (warn) A.toast(warn);
  }
  function copyButton(out) {
    const copy = h('button', { class: 'btn hidden' }, 'Copy');
    copy.onclick = async () => { try { await navigator.clipboard.writeText(out.value); A.toast('Copied. Now paste it into live/bot.json on GitHub.'); } catch (e) { out.select(); A.toast('Press Ctrl/Cmd+C to copy.'); } };
    return copy;
  }
  const EDIT_URL = 'https://github.com/Just-Rice/trading-lab/edit/main/live/bot.json';

  async function renderBot() {
    const [cfg, logs] = await Promise.all([fetchRepoJSON('live/bot.json'), fetchRepoJSON('live/auto-log.json')]);
    const pill = $('botStatus'), body = $('botBody');
    const has = cfg && cfg.bots && cfg.bots.length, on = has && cfg.enabled;
    pill.className = 'pill ' + (on ? 'ok' : '');
    pill.textContent = on ? `On · ${cfg.bots.length} robot${cfg.bots.length > 1 ? 's' : ''}` : has ? 'Paused' : 'Off';
    body.innerHTML = '';
    if (!cfg) { pill.textContent = 'Unknown'; body.append(h('p', {}, "Couldn't reach GitHub, so this page can't tell whether the robot is on. ", h('button', { class: 'btn', onclick: renderBot }, 'Try again'))); return; }
    checkMissed(cfg, logs);
    if (has) {
      // Change the running bot's budgets (or pause it) without starting over.
      body.append(h('p', {}, h('b', {}, on ? 'Running: ' : 'Paused: '), cfg.bots.map(x => `${x.name} (${botWhat(x)}, ${budgetText(x)})`).join('; ') + '.'));
      const box = h('details', { class: 'fold setup' }, h('summary', {}, 'Change budgets, or pause it'));
      const fields = cfg.bots.map(x => ({ x, f: budgetField(x) }));
      for (const { x, f } of fields) box.append(h('div', { class: 'bot-pick' }, h('b', { style: 'flex:1' }, `${x.name}`), f.el));
      const enabled = h('input', { type: 'checkbox' }); enabled.checked = !!cfg.enabled;
      box.append(h('label', { class: 'check', style: 'margin:10px 0' }, enabled, 'Switched on (untick to pause it; it keeps any shares it holds)'));
      const out = h('textarea', { class: 'json hidden', readonly: true, 'aria-label': 'Updated bot settings' }), copy = copyButton(out);
      const make = h('button', { class: 'btn primary' }, 'Make updated settings');
      make.onclick = () => botSettingsOut(out, copy, fields.map(({ x, f }) => { const { allocation, ...rest } = x; return { ...rest, ...f.get() }; }), enabled.checked);
      box.append(h('div', { class: 'btns', style: 'margin:10px 0' }, make, copy, h('a', { class: 'btn ghost', href: EDIT_URL, target: '_blank', rel: 'noopener' }, 'Open live/bot.json on GitHub')), out,
        h('p', { class: 'hint' }, 'Copy the updated settings, open live/bot.json on GitHub, replace everything in it, and press Commit changes. The new budget applies from its next purchase; shares it already holds are not resized.'));
      body.append(box);
    } else body.append(h('p', { class: 'hint' }, 'It is switched off. Follow the setup steps below to turn it on.'));
    const all = Array.isArray(logs) ? logs : [], list = all.slice(0, 40);
    if (on) body.append(runDays(all));
    if (!list.length) return;
    const table = h('div', { class: 'tbl-wrap' });
    table.innerHTML = `<table class="data"><thead><tr><th class="l">When</th><th class="l">Robot</th><th class="l">Action</th><th>Qty</th><th>Price</th><th class="l">Why</th></tr></thead><tbody>${list.map(e => `<tr><td class="l">${new Date(e.time).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td class="l">${esc(e.name || '')} <span class="muted">${esc(e.sym || '')}</span></td><td class="l"><b>${esc(e.action)}</b></td><td>${e.qty || ''}</td><td>${e.price ? fmt.price(e.price) : ''}</td><td class="l wrap">${esc(e.why || e.note || '')}</td></tr>`).join('')}</tbody></table>`;
    body.append(h('details', { class: 'fold' }, h('summary', {}, 'Everything it did'), table));
  }

  /* Did the daily robot turn up? Every run writes to live/auto-log.json, so a trading day with no entry is a missed one. */
  const RUN_URL = 'https://github.com/Just-Rice/trading-lab/actions/workflows/auto-trade.yml';
  const logDay = (e) => A.isoToDay(nyDate(new Date(e.time)));
  function didWhat(entries) {
    const say = { buy: 'Bought', sell: 'Sold', error: 'Had a problem with' };
    const news = entries.filter(e => say[e.action]).map(e => `${say[e.action]} ${e.sym}${e.price ? ' at ' + fmt.price(e.price) : ''}`);
    return news.length ? news.join('. ') : entries.some(e => e.action === 'rebalance') ? 'Set the mix for the month' : 'Nothing to do';
  }
  function runDays(logs) {
    const box = h('div', { class: 'run-days' }), line = (day, what, sub) => box.append(h('div', { class: 'run-day' }, h('span', {}, day), h('div', {}, h('b', {}, what), h('span', { class: 'row-sub' }, sub))));
    const label = (d) => new Date(d * 864e5).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
    const first = logs.length ? Math.min(...logs.map(logDay)) : Infinity, today = todayDay();
    const days = [];
    for (let d = today; days.length < 5 && d >= first; d--) if (isTradingDay(d)) days.push(d);
    for (const d of days.reverse()) {
      const mine = logs.filter(e => logDay(e) === d);
      if (mine.length) line(label(d), 'Ran', didWhat(mine));
      else if (Date.now() < runAt(d) + RUN_GRACE) line(label(d), 'Not yet', `Due at about ${nyTime(runAt(d))} New York time`);
      else line(label(d), "Didn't run", 'Nothing was bought or sold');
    }
    const n = nextRun();
    line(label(n.day), 'Next run', `At about ${nyTime(runAt(n.day))} New York time${logs.length ? '' : ". If that passes and nothing shows here, look at the robot's page on GitHub"}`);
    return box;
  }
  const SKIP = 'tradinglab.missedSkip'; // the day you chose to leave
  function checkMissed(cfg, logs) {
    const day = todayDay(), now = Date.now(), skipped = (() => { try { return localStorage.getItem(SKIP) === String(day); } catch (e) { return false; } })();
    const missed = cfg && cfg.enabled && (cfg.bots || []).length && Array.isArray(logs) && logs.length && isTradingDay(day) && now > runAt(day) + RUN_GRACE && !logs.some(e => logDay(e) === day);
    if (!missed || skipped) { TLNotice.clear('missed'); return; }
    const next = nextRun(now), leave = { label: `Leave it until ${weekday(next.day)}`, run: () => { try { localStorage.setItem(SKIP, String(day)); } catch (e) { /* storage blocked */ } TLNotice.clear('missed'); } };
    const closed = nyDate() + new Date().toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' }) >= nyDate() + '16:00';
    TLNotice.stand('missed', closed
      ? { title: "The daily robot didn't run today.", body: `The market has closed, so there is nothing to catch up on. Your practice account stayed as it was. Next run: ${next.text}.`, actions: [leave, { label: 'See why on GitHub', href: RUN_URL }] }
      : { title: `It's ${nyTime(now)} in New York and the daily robot hasn't run.`, body: `It was due at about ${nyTime(runAt(day))}. Until it runs, your practice account stays as it is.`, actions: [{ label: 'Run it now on GitHub', href: RUN_URL }, leave] });
  }
  async function watchRobot() {
    if (!navigator.onLine) return;
    const cfg = await fetchRepoJSON('live/bot.json');
    if (cfg && cfg.enabled) checkMissed(cfg, await fetchRepoJSON('live/auto-log.json')); else TLNotice.clear('missed');
  }

  function renderBotMaker() {
    const el = $('botMaker');
    el.innerHTML = '';
    if (!A.S.forward.length) { el.append(h('p', { class: 'hint' }, 'First lock in at least one forward test (the bot runs forward tests, so their settings are frozen).')); return; }
    el.append(h('p', { class: 'hint' }, 'The budget is the most each bot puts into one purchase, in dollars or as a share of your Alpaca account. The strategy\'s "money per trade" setting then applies to that budget.'));
    const picks = [];
    for (const f of A.S.forward) {
      const cb = h('input', { type: 'checkbox', 'aria-label': 'Include ' + f.name }), bf = budgetField(null);
      picks.push({ f, cb, bf });
      el.append(h('div', { class: 'bot-pick' }, h('label', { class: 'check', style: 'flex:1' }, cb, h('b', {}, f.name)), bf.el));
    }
    const out = h('textarea', { class: 'json hidden', readonly: true, 'aria-label': 'Bot settings' }), copy = copyButton(out);
    const make = h('button', { class: 'btn primary' }, 'Make robot settings');
    make.onclick = () => {
      const chosen = picks.filter(p => p.cb.checked);
      if (!chosen.length) { A.toast('Tick at least one forward test.'); return; }
      botSettingsOut(out, copy, chosen.map(p => p.f.kind === 'portfolio'
        ? { type: 'portfolio', name: p.f.name, ...p.bf.get(), strategy: p.f.strat }
        : { name: p.f.name, sym: p.f.sym, ...p.bf.get(), strategy: p.f.strat }), true);
    };
    el.append(h('div', { class: 'btns', style: 'margin:10px 0' }, make, copy), out);
  }

  /* ---------- alerts (ntfy.sh) ---------- */
  const NKEY = 'tradinglab.ntfy';
  const ntfyTopic = () => ($('ntfyTopic').value || '').trim();
  async function sendAlert(title, body) {
    const t = ntfyTopic();
    if (!t) return false;
    try { const r = await fetch('https://ntfy.sh/' + encodeURIComponent(t), { method: 'POST', body, headers: { Title: title } }); return r.ok; } catch (e) { return false; }
  }
  function initAlerts() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(NKEY) || '{}'); } catch (e) { /* storage blocked */ }
    $('ntfyTopic').value = saved.topic || ''; $('ntfyWatch').checked = saved.watch !== false;
    const status = () => { const p = $('ntfyStatus'); p.className = 'pill ' + (ntfyTopic() ? 'ok' : ''); p.textContent = ntfyTopic() ? 'On' : 'Off'; };
    const save = () => { try { localStorage.setItem(NKEY, JSON.stringify({ topic: ntfyTopic(), watch: $('ntfyWatch').checked })); } catch (e) { /* storage blocked */ } status(); };
    $('ntfyTopic').onchange = save; $('ntfyWatch').onchange = save;
    $('ntfyMake').onclick = () => {
      const a = new Uint8Array(10); crypto.getRandomValues(a);
      $('ntfyTopic').value = 'tradinglab-' + [...a].map(x => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');
      save(); $('ntfyMsg').textContent = 'Now subscribe to this exact name in the ntfy app, then press Send a test.';
    };
    $('ntfyTest').onclick = async () => {
      if (!ntfyTopic()) { $('ntfyMsg').textContent = 'Make or type a channel name first.'; return; }
      $('ntfyMsg').textContent = (await sendAlert('Trading Lab', 'Test alert: your robot\'s trades will show up here.')) ? 'Sent. Check the ntfy app.' : "Couldn't reach ntfy.sh. Check your connection and try again.";
    };
    status();
  }

  /* ---------- Stop everything ----------
   * Works through everything that can trade, shows how many things are still on, and always
   * offers the next step until that number is 0. Each item: { id, name, detail, tag, on, what, alt, btn, run }. */
  let stop = null, pausePoll = 0;
  function initKill() {
    const btn = $('killBtn'), label = btn.textContent;
    let armed = 0;
    btn.onclick = () => {
      if (!armed) { btn.textContent = 'Press again to stop everything'; armed = setTimeout(() => { armed = 0; btn.textContent = label; }, 4000); return; }
      clearTimeout(armed); armed = 0; btn.textContent = label;
      stopEverything();
    };
  }
  function setItem(x) { const k = stop.items.findIndex(y => y.id === x.id); if (k < 0) stop.items.push(x); else stop.items[k] = x; drawStop(); }
  const off = (id, name, detail, tag = 'Off') => setItem({ id, name, detail, tag, on: false });

  async function stopEverything() {
    stop = { at: shortClock(), items: [], busy: true, cfg: null };
    if (W) { stopWatch(); off('watch', 'Live watch', `Stopped at ${stop.at}`); }
    drawStop(); $('killOut').scrollIntoView({ behavior: 'smooth', block: 'start' });
    await Promise.all([sellThere(), checkRobot()]);
    stop.busy = false; drawStop();
    const still = stop.items.filter(x => x.on);
    sendAlert('Trading Lab', still.length ? `You pressed Stop everything. Still on: ${still.map(x => x.name).join(', ')}.` : 'You pressed Stop everything. Everything is off.');
  }

  const ACCT = 'Alpaca practice account';
  async function sellThere() {
    if (!alp) {
      setItem({ id: 'alpaca', name: ACCT, detail: "Not connected in this browser", tag: 'Not checked', on: !!loadKeys(),
        what: "This page couldn't reach your practice account, so nothing was sold there.", alt: 'Once it connects, this page sells what is there straight away. You can also sell from the Alpaca app.', btn: 'Connect Alpaca', run: () => showCard('alpacaCard') });
      return;
    }
    try {
      const orders = await alp.orders('open', 100);
      if (orders && orders.length) { await alp.cancelAllOrders(); off('orders', `${orders.length} waiting order${orders.length === 1 ? '' : 's'}`, `Cancelled at ${shortClock()}`); }
      const held = await alp.positions() || [];
      off('alpaca', ACCT, held.length ? `Checked at ${shortClock()}` : 'Holds nothing');
      await Promise.all(held.map(p => sellOne(p.symbol, +p.qty)));
      setTimeout(refreshAccount, 2500);
    } catch (e) {
      setItem({ id: 'alpaca', name: ACCT, detail: `Not reached at ${shortClock()}`, tag: 'Still on', on: true, what: `Your practice account didn't answer (${e.message}), so it may still hold shares.`, alt: 'If it keeps failing, sell from the Alpaca app.', btn: 'Try again', run: sellThere });
    }
  }
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  async function sellOne(sym, qty) {
    const id = 'pos:' + sym, name = `${sym}, ${+qty.toFixed(3)} share${qty === 1 ? '' : 's'}`;
    const stuck = (detail, what) => setItem({ id, name, detail, tag: 'Still on', on: true, what, alt: `If it refuses twice, sell ${sym} in the Alpaca app, then press the button again.`, btn: `Sell ${sym} again`, run: () => sellOne(sym, qty) });
    setItem({ id, name, detail: 'Selling now', tag: 'Selling', on: true, wait: true, what: `Selling your ${sym} shares.` });
    try { await TLAlpaca.sellAll(alp, sym); } catch (e) {
      // Already gone: it sold between the two calls.
      if (e.status === 404) { off(id, name, `Sold at ${shortClock()}`); return; }
      stuck(`Sale refused at ${shortClock()}`, `Your ${sym} shares did not sell. Alpaca said: ${e.message}.${/insufficient|held/i.test(e.message) ? ' An old order may still have hold of them, and it usually lets go within a minute.' : ''}`); return;
    }
    if (W) W.justSold = true;
    try {
      for (let k = 0; k < 4; k++) { await wait(2500); if (!await alp.position(sym)) { off(id, name, `Sold at ${shortClock()}`); return; } }
      const c = await alp.clock();
      if (!c.is_open) { off(id, name, `Order placed. It sells when the market opens, ${until(c.next_open)}`, 'Sells at the open'); return; }
    } catch (e) { /* the order went in, but this page can't confirm it */ }
    stuck(`Order sent at ${shortClock()}, not filled yet`, `The order to sell your ${sym} shares went in, but Alpaca hasn't confirmed it.`);
  }

  // The robot lives on GitHub, so pausing it takes one paste there. This page copies the change and then checks it took.
  async function checkRobot() {
    const cfg = await fetchRepoJSON('live/bot.json');
    if (!stop) return;
    stop.cfg = cfg;
    if (!cfg) { setItem({ id: 'robot', name: 'Daily robot', detail: "Couldn't reach GitHub to check", tag: 'Not checked', on: true, what: "This page couldn't check whether the daily robot is on.", alt: 'You can look at live/bot.json on GitHub yourself.', btn: 'Check again', run: checkRobot }); return; }
    if (cfg.enabled && (cfg.bots || []).length) {
      const asked = stop.asked;
      setItem({ id: 'robot', name: 'Daily robot', detail: `Next run ${nextRun().text}`, tag: 'Still on', on: true,
        what: asked ? `Waiting for the change to show up on GitHub. Checked at ${shortClock()}; this page looks again every 15 seconds.` : `That leaves the daily robot. It runs ${nextRun().text} and could buy again.`,
        alt: asked ? 'GitHub can take a few minutes. Paste over everything in the file, then press Commit changes.' : 'This copies the change and opens GitHub. Paste it over everything there, press Commit changes, and this page checks for you.',
        btn: asked ? 'Copy it and open GitHub again' : 'Pause the daily robot', run: () => changeRobot(false) });
    } else {
      stop.paused = !!stop.asked || stop.paused;
      off('robot', 'Daily robot', stop.asked ? `Paused at ${shortClock()}` : 'It was already off');
      stop.asked = false; TLNotice.clear('missed');
    }
  }
  function changeRobot(enabled) {
    const text = JSON.stringify({ ...stop.cfg, enabled }, null, 2);
    stop.text = text; stop.copied = true;
    if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => { stop.copied = false; drawStop(); }); else stop.copied = false;
    window.open(EDIT_URL, '_blank', 'noopener');
    clearInterval(pausePoll);
    if (enabled) { stop.paused = false; drawStop(); A.toast({ title: 'Copied. Paste it on GitHub to turn the robot back on.', body: 'Replace everything in live/bot.json, then press Commit changes. It will not buy back what was sold.' }); return; }
    stop.asked = true; checkRobot();
    const until20 = Date.now() + 20 * 60000;
    pausePoll = setInterval(() => { if (!stop || !stop.asked || Date.now() > until20) { clearInterval(pausePoll); return; } checkRobot(); }, 15000);
  }

  function drawStop() {
    const el = $('killOut');
    el.classList.toggle('hidden', !stop);
    $('killBtn').classList.toggle('hidden', !!stop);
    if (!stop) { el.innerHTML = ''; return; }
    // Shares first: the daily robot can wait until its next run.
    const on = stop.items.filter(x => x.on).sort((a, b) => (a.id === 'robot') - (b.id === 'robot')), n = on.length, first = on.find(x => x.run) || on[0], done = !n && !stop.busy;
    const later = stop.items.some(x => x.tag === 'Sells at the open');
    el.innerHTML = '';
    const big = h('div', { class: 'stop-now' + (done ? ' done' : ''), 'aria-live': 'polite' },
      h('span', {}, `You pressed Stop everything at ${stop.at}`),
      h('h2', {}, h('span', { class: 'stop-n' }, String(n)), done ? 'things are on. You can close this.' : n ? `thing${n === 1 ? ' is' : 's are'} still on.` : 'Checking everything.'),
      h('p', {}, first ? first.what : done ? (later ? 'Your sale is in line and fills when the market opens. Nothing left for you to do.' : 'Nothing here will trade until you start it again.') : 'This takes a few seconds.'));
    if (first && first.run) big.append(h('button', { class: 'btn', onclick: first.run }, first.btn));
    if (first && first.alt) big.append(h('p', { class: 'stop-alt' }, first.alt));
    if (done && stop.paused) big.append(h('button', { class: 'btn', onclick: () => changeRobot(true) }, 'Turn the daily robot back on'), h('p', { class: 'stop-alt' }, 'Changed your mind? This undoes the pause. It will not buy back what you sold.'));
    if (stop.text) {
      const ta = h('textarea', { class: 'json', readonly: true, 'aria-label': 'The new settings' }); ta.value = stop.text;
      const d = h('details', {}, h('summary', {}, stop.copied ? 'Show what was copied' : "It couldn't copy by itself. Copy this instead"), ta);
      d.open = !stop.copied; big.append(d);
    }
    const list = h('div', { class: 'stop-list' }, h('h3', {}, 'Everything that could trade'));
    for (const x of [...on, ...stop.items.filter(y => !y.on)]) list.append(h('div', { class: 'row' + (x.on ? ' is-on' : '') }, h('div', { class: 'row-text' }, h('b', {}, x.name), h('span', { class: 'row-sub' }, x.detail)), h('strong', { class: 'tag' }, x.tag)));
    list.append(h('p', { class: 'hint' }, 'This is all practice money. Nothing here can touch a real account.'), h('button', { class: 'btn', onclick: () => { clearInterval(pausePoll); stop = null; drawStop(); renderBot(); } }, 'Close this'));
    el.append(big, list);
  }

  /* ---------- boot ---------- */
  function boot() {
    document.querySelectorAll('.run-hour').forEach(x => { x.textContent = nyTime(runAt(nextRun().day)); });
    initKeys(); initFinnhub(); pickDefaultSource(); initWatchBudget(); initAlerts(); initKill();
    if (acct.trades.length === 0 && acct.shares === 0 && acct.start !== watchBudget()) { acct = freshAcct(); saveAcct(); }
    $('wSrc').addEventListener('change', () => { $('wSrc').dataset.touched = '1'; });
    fillAlgoSelect(); fillSymSelect();
    $('wAlgo').onchange = () => { const a = chosenAlgo(); if (a && a.sym) $('wSym').value = a.sym; };
    $('wStart').onclick = startWatch;
    $('wStop').onclick = () => stopWatch();
    $('wReset').onclick = () => {
      const old = acct; acct = freshAcct(); saveAcct(); renderWatchAccount();
      A.toast({ title: `The pretend account starts again with ${fmt.money(acct.start)}.`, actions: [{ label: 'Undo', run: () => { acct = old; saveAcct(); renderWatchAccount(); } }] });
    };
    $('acctRefresh').onclick = () => alp ? refreshAccount() : A.toast('Connect your Alpaca key first.');
    // Runs however the tab is opened: its tab button, the Home page's "Go live" card, or a link.
    document.addEventListener('tl-show-live', () => { renderForward(); renderBot(); fillAlgoSelect(); if (alp) refreshAccount(); refreshClock(); });
    document.addEventListener('tl-forward', () => { fillAlgoSelect(); if (A.S.tab === 'live') renderForward(); else renderBotMaker(); });
    document.addEventListener('tl-strategies', fillAlgoSelect);
    watchRobot(); setInterval(watchRobot, 10 * 60000);
  }
  if (A.ready) boot(); else document.addEventListener('tl-ready', boot, { once: true });
})();
