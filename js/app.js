/* Trading Lab app: state, data loading, the Test page (one stock, build your own) and My robots. */
(function () {
  'use strict';
  const { Results, meaning, heatmap, lineChart, fmt, esc } = window.TLCharts;
  const { renderBody, dialsEditor, summary, h } = window.TLBuilder;
  const $ = (id) => document.getElementById(id);

  /* ---------- state ---------- */
  const KEY = 'tradinglab.v1';
  const DEFAULTS = {
    market: { sym: 'SPY', period: 'all', start: '', end: '', capital: 10000, fee: 0.05, slip: 0.05, tax: { on: false, st: 24, lt: 15 } },
    auto: { stratId: 'shield', strat: null, goal: 'sharpe', split: 70, budget: 1500, minTrades: 5 },
    edit: { strat: null, sourceId: 'trend' },
    pf: { stratId: 'pf-balanced', strat: null },
    custom: [], portfolios: [], setups: [], forward: [], bin: [], tab: 'auto',
  };
  let S;
  try { S = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { S = null; }
  S = Object.assign(TL.clone(DEFAULTS), S || {});
  for (const k of ['market', 'auto', 'edit', 'pf']) S[k] = Object.assign(TL.clone(DEFAULTS[k]), S[k] || {});
  // Home became the Test page.
  if (S.tab === 'home') S.tab = 'auto';
  // Deleted things wait in S.bin for 30 days before they are really gone.
  const BIN_DAYS = 30;
  S.bin = S.bin.filter(b => Date.now() - b.at < BIN_DAYS * 864e5);

  let saveTimer = 0;
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); TLNotice.clear('storage'); } catch (e) {
      TLNotice.stand('storage', {
        title: "This browser isn't saving your work.", body: 'Its storage is full or switched off, so your robots will be gone when you close this page. Download a copy to keep them.',
        actions: [{ label: 'Download a backup', run: downloadBackup }],
      });
    }
  }
  function persist() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 150); }
  window.addEventListener('pagehide', () => { if (saveTimer) save(); });

  const toast = (msg) => TLNotice.show(msg);
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  /* ---------- data ---------- */
  let manifest = { tickers: [] };
  const rawCache = new Map(), seriesCache = new Map();
  const metaOf = (sym) => manifest.tickers.find(t => t.s === sym);
  // Answers that sw.js took from its saved copy mean the network couldn't be reached.
  async function fetchJSON(url, opt) {
    const r = await fetch(url, opt);
    if (!r.ok) throw new Error(`The site answered ${r.status}`);
    if (r.headers.get('x-saved-copy')) noConnection();
    return r.json();
  }
  function loadRaw(sym) {
    if (!rawCache.has(sym)) {
      rawCache.set(sym, fetchJSON(`data/${sym}.json?v=${encodeURIComponent(manifest.updated || '')}`).catch(e => {
        rawCache.delete(sym);
        noConnection();
        throw new Error(`The prices for ${placeName(sym)} didn't load, and there is no saved copy on this device.`);
      }));
    }
    return rawCache.get(sym);
  }

  /* No connection: say how old the prices are, keep everything else working, and keep trying. */
  const RETRY_MS = 60000;
  let retryTimer = 0;
  const lastPriceDay = () => manifest.tickers.reduce((a, t) => t.to > a ? t.to : a, '');
  const clock = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(' ', '').toLowerCase();
  function noConnection(tried) {
    const last = lastPriceDay(), again = { label: 'Try again', run: () => reconnect(true) };
    const tail = tried ? `Still nothing at ${clock()}. It retries by itself every minute.` : 'It retries by itself every minute.';
    TLNotice.stand('net', last ? {
      title: `No connection. Prices stop at ${new Date(isoToDay(last) * 864e5).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}.`,
      body: `Everything here is right up to that day. ${tail}`,
      actions: [again, { label: 'Play a hidden year while you wait', run: () => showTab('game') }],
    } : { title: "The prices didn't load.", body: `Trading Lab needs a connection the first time it opens on a device. ${tail}`, actions: [again] });
    clearInterval(retryTimer); retryTimer = setInterval(reconnect, RETRY_MS);
  }
  async function reconnect(asked) {
    try {
      const r = await fetch('data/manifest.json', { cache: 'no-cache' });
      if (!r.ok || r.headers.get('x-saved-copy')) throw new Error('offline');
      const fresh = await r.json();
      clearInterval(retryTimer); TLNotice.clear('net');
      if (!window.TLApp.ready) { start(fresh); return; }
      if (fresh.updated !== manifest.updated) { rawCache.clear(); seriesCache.clear(); uniCache.clear(); manifest = fresh; stampPrices(); }
      TLNotice.show({ title: 'Connected again.', body: `Prices are up to ${fmt.date(isoToDay(lastPriceDay()))}.` });
      marketChanged();
    } catch (e) { if (asked === true) noConnection(true); }
  }
  window.addEventListener('offline', () => noConnection());
  window.addEventListener('online', () => reconnect());
  function stampPrices() { $('dataStamp').textContent = `Prices up to ${fmt.date(isoToDay(lastPriceDay()))}, updated every weeknight`; }

  async function loadSeries(sym) {
    if (!seriesCache.has(sym)) seriesCache.set(sym, TL.makeSeries(await loadRaw(sym), metaOf(sym)));
    return seriesCache.get(sym);
  }
  const isoToDay = (iso) => Math.floor(Date.parse(iso + 'T00:00:00Z') / 86400000);

  // Portfolios: every fund they may hold, lined up on the S&P 500's trading days.
  const pfSyms = (st) => [...new Set(['SPY', 'IEF', ...(st.assets || []), ...(st.safe && st.safe !== 'cash' ? [st.safe] : [])])].filter(x => metaOf(x));
  const uniCache = new Map();
  async function loadUniverse(syms) {
    const list = [...new Set(['SPY', ...syms])].sort(), key = list.join(',');
    if (!uniCache.has(key)) {
      const series = await Promise.all(list.map(loadSeries)), map = {};
      list.forEach((x, k) => { map[x] = series[k]; });
      // line everything up on the longest history (the 1926 series when it's included)
      const cal = list.reduce((a, x) => map[x].t[0] < map[a].t[0] ? x : a, 'SPY');
      const U = TL.alignUniverse(map, cal); U.calSym = cal;
      uniCache.set(key, U);
    }
    return uniCache.get(key);
  }
  // The years to test, on the portfolio calendar; start once there is a year of history.
  // Start once every fund in the portfolio has a year of history, so early years aren't secretly all stocks.
  function pfRange(U, st, m = S.market) {
    const r = rangeFor(U.cal, m);
    if (!r) return null;
    let from = Math.max(r.from, TL.WARM);
    for (const sym of (st && st.assets) || []) {
      const idx = U.idx[sym]; if (!idx) continue;
      let i = from; while (i < U.cal.n && idx[i] < TL.WARM) i++;
      from = Math.max(from, i);
    }
    return r.to - from >= 60 ? { from, to: r.to } : null;
  }
  function pfBenchmarks(U, from, to, capital, fee, slip) {
    const o = { from, to, capital, fee, slip, tax: taxRates() };
    // On the 1926 calendar the benchmark is the whole US market, and there is no 60/40 (the bond funds start in 2002).
    if (U.calSym === 'USMKT') {
      const mk = { type: 'portfolio', mode: 'fixed', assets: ['USMKT'], weights: { USMKT: 100 }, safe: 'cash', params: {} };
      return { spy: TL.backtestPortfolio(U, mk, o), sixty: null, label: 'the US market' };
    }
    const spy = { type: 'portfolio', mode: 'fixed', assets: ['SPY'], weights: { SPY: 100 }, safe: 'cash', params: {} };
    const sixty = { type: 'portfolio', mode: 'fixed', assets: ['SPY', 'IEF'], weights: { SPY: 60, IEF: 40 }, safe: 'cash', params: {} };
    return { spy: TL.backtestPortfolio(U, spy, o), sixty: TL.backtestPortfolio(U, sixty, o), label: 'the S&P 500' };
  }
  // Estimated tax rates, when the viewer has switched taxes on.
  function taxRates() { const t = S.market.tax; return t && t.on ? { st: +t.st || 0, lt: +t.lt || 0 } : null; }

  // Named stretches of history (need a long-history series to reach back that far)
  const PERIODS = { dep: ['1928-01-01', '1949-12-31'], post: ['1950-01-01', '2000-12-31'], seventies: ['1966-01-01', '1982-12-31'] };
  function rangeFor(s, m = S.market) {
    let from = 0, to = s.n - 1;
    if (m.period === 'custom') {
      if (m.start) from = TL.indexOnOrAfter(s, isoToDay(m.start));
      if (m.end) to = Math.min(s.n - 1, TL.indexOnOrAfter(s, isoToDay(m.end) + 1) - 1);
    } else if (PERIODS[m.period]) {
      const [a, b] = PERIODS[m.period];
      from = TL.indexOnOrAfter(s, isoToDay(a)); to = Math.min(s.n - 1, TL.indexOnOrAfter(s, isoToDay(b) + 1) - 1);
    } else if (m.period !== 'all') {
      from = TL.indexOnOrAfter(s, s.t[to] - Math.round(+m.period * 365.25));
    }
    // Leave about a year of history first, so every rule's averages are ready on day one.
    from = Math.max(TL.WARM, from);
    if (to - from < 60) return null;
    return { from, to };
  }

  /* ---------- strategies ---------- */
  function allStrategies() { return [...TL.RECIPES, ...S.custom]; }
  function getStrategy(id) { return allStrategies().find(s => s.id === id); }
  function strategyOptions(sel, current) {
    sel.innerHTML = '';
    const g1 = h('optgroup', { label: 'Ready-made' }), g2 = h('optgroup', { label: 'My robots' });
    TL.RECIPES.forEach(r => g1.append(h('option', { value: r.id }, r.name)));
    S.custom.forEach(r => g2.append(h('option', { value: r.id }, r.name)));
    sel.append(g1); if (S.custom.length) sel.append(g2);
    sel.value = getStrategy(current) ? current : 'shield';
  }

  /* ---------- theme + tabs ---------- */
  $('themeBtn').onclick = () => {
    const dark = getComputedStyle(document.documentElement).colorScheme === 'dark';
    const next = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('tradinglab.theme', next); } catch (e) { /* ignore */ }
    TLCharts.restyleAll();
  };

  /* Four places: Test, My robots, Live, Play. Test holds one stock, a portfolio and build your own. */
  const TEST = ['auto', 'portfolio', 'custom'];
  const tabHooks = {};
  const examOn = { auto: false, portfolio: false };
  function showTab(name) {
    if (!$('tab-' + name)) name = 'auto';
    S.tab = name; persist();
    const place = TEST.includes(name) ? 'test' : name;
    if (place === 'test') S.test = name;
    const mark = (b, on) => { if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); };
    document.querySelectorAll('.nav [data-nav]').forEach(b => mark(b, b.dataset.nav === place));
    document.querySelectorAll('.kinds [data-go]').forEach(b => mark(b, b.dataset.go === name));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('hidden', p.id !== 'tab-' + name));
    document.querySelectorAll('#ask [data-for]').forEach(x => x.classList.toggle('hidden', x.dataset.for !== name));
    $('mSymWrap').classList.toggle('hidden', name === 'portfolio');
    layoutTest();
    drawHero();
    if (tabHooks[name]) tabHooks[name]();
    window.scrollTo({ top: 0 });
  }
  // While an exam is on the page it is the only thing on the page.
  function layoutTest() {
    const test = TEST.includes(S.tab), exam = !!examOn[S.tab];
    $('ask').classList.toggle('hidden', !test || exam);
    $('costs').classList.toggle('hidden', !test || exam);
    for (const k of Object.keys(examOn)) $('tab-' + k).classList.toggle('in-exam', examOn[k]);
  }
  function setExam(tab, on) { examOn[tab] = on; layoutTest(); if (S.tab === tab) window.scrollTo({ top: 0 }); }

  document.querySelectorAll('.nav [data-nav]').forEach(b => b.onclick = () => showTab(b.dataset.nav === 'test' ? S.test || 'auto' : b.dataset.nav));
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); showTab(go.dataset.go); }
  });

  /* ---------- the sentence and its answer ---------- */
  // "Crash shield (researched)" and "Gentle boost: 1.5x while…" are too long to sit in a sentence.
  const shortName = (st) => st.name.replace(/\s*\(researched\)/, '').split(':')[0];
  function placeName(sym) {
    if (sym === 'SPY') return 'the S&P 500';
    const m = metaOf(sym); if (!m) return sym;
    const n = m.n.replace(/\s*\(.*?\)/g, '').replace(/ since 1926$/, '');
    return /(fund|market)$/.test(n) ? 'the ' + n : n;
  }
  function periodText(r) {
    const m = S.market, my = (d) => new Date(d * 864e5).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    if (PERIODS[m.period]) return `from ${PERIODS[m.period].map(x => x.slice(0, 4)).join(' to ')}`;
    if (m.period === 'custom') return r ? `from ${my(r.fromDay)} to ${my(r.toDay)}` : 'between two dates';
    if (m.period !== 'all') return `for the last ${m.period} years`;
    return r ? `since ${fmt.year(r.fromDay)}` : 'since the start';
  }
  const heroes = {}; // the latest answer for each kind of test
  function setHero(tab, r) { heroes[tab] = r; if (S.tab === tab) drawHero(); }
  function drawHero() {
    if (!TEST.includes(S.tab)) return;
    const r = heroes[S.tab], ok = r && !r.error;
    $('aStratText').textContent = S.auto.strat ? shortName(S.auto.strat) : '';
    $('pStratText').textContent = S.pf.strat ? shortName(S.pf.strat) : '';
    $('cStratText').textContent = S.edit.strat ? S.edit.strat.name : '';
    $('mSymText').textContent = placeName(S.market.sym);
    $('mPeriodText').textContent = periodText(ok ? r : null);
    if (document.activeElement !== $('mCapital')) $('mCapital').value = S.market.capital.toLocaleString('en-US');
    sizeCapital();
    $('main').classList.toggle('no-answer', !!(r && r.error));
    if (r) { roll($('heroNum'), ok ? r.final : null); $('heroMeaning').innerHTML = ok ? meaning(r) : esc(r.error); }
  }
  // The box is as wide as what's in it, so it reads as a word in the sentence.
  function sizeCapital() { $('mCapital').parentElement.dataset.value = $('mCapital').value || '0'; }
  $('mCapital').addEventListener('input', sizeCapital);
  // Numbers roll to their new value, so a change is something you see happen.
  let rolling = 0;
  function roll(el, to) {
    cancelAnimationFrame(rolling);
    const from = +el.dataset.value || 0;
    if (to == null) { el.textContent = '–'; el.dataset.value = ''; return; }
    el.dataset.value = to;
    if (from === to || !from || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = fmt.money(to); return; }
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 450), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt.money(k < 1 ? from + (to - from) * e : to);
      if (k < 1) rolling = requestAnimationFrame(step);
    };
    rolling = requestAnimationFrame(step);
  }

  /* ---------- market bar ---------- */
  function initMarket() {
    const sel = $('mSym'), groups = {};
    manifest.tickers.forEach(t => (groups[t.g] = groups[t.g] || []).push(t));
    for (const [g, list] of Object.entries(groups)) {
      const og = h('optgroup', { label: g });
      list.forEach(t => og.append(h('option', { value: t.s }, `${t.s}: ${t.n}`)));
      sel.append(og);
    }
    const m = S.market;
    if (!metaOf(m.sym)) m.sym = 'SPY';
    sel.value = m.sym; $('mPeriod').value = m.period;
    $('mStart').value = m.start; $('mEnd').value = m.end;
    $('mFee').value = m.fee; $('mSlip').value = m.slip;
    m.tax = Object.assign({ on: false, st: 24, lt: 15 }, m.tax || {});
    $('mTaxOn').checked = m.tax.on; $('mTaxSt').value = m.tax.st; $('mTaxLt').value = m.tax.lt;
    const showCustom = () => { const c = m.period === 'custom'; $('mStartWrap').classList.toggle('hidden', !c); $('mEndWrap').classList.toggle('hidden', !c); };
    showCustom();
    const onChange = () => {
      m.sym = sel.value; m.period = $('mPeriod').value;
      if (m.period === 'custom' && !m.start) { const t = metaOf(m.sym); m.start = t.from; m.end = t.to; $('mStart').value = m.start; $('mEnd').value = m.end; }
      m.start = $('mStart').value; m.end = $('mEnd').value;
      m.capital = Math.max(100, +$('mCapital').value.replace(/[^\d.]/g, '') || 10000);
      m.fee = Math.max(0, +$('mFee').value || 0); m.slip = Math.max(0, +$('mSlip').value || 0);
      m.tax = { on: $('mTaxOn').checked, st: Math.max(0, +$('mTaxSt').value || 0), lt: Math.max(0, +$('mTaxLt').value || 0) };
      showCustom(); persist(); drawHero(); marketChanged();
    };
    ['mSym', 'mPeriod', 'mStart', 'mEnd', 'mCapital', 'mFee', 'mSlip', 'mTaxOn', 'mTaxSt', 'mTaxLt'].forEach(id => $(id).addEventListener('change', onChange));
  }
  function marketChanged() {
    dropExam();
    autoStale = true; customStale = true;
    if (S.tab === 'auto') refreshAuto(); else if (S.tab === 'custom') refreshCustom();
    document.dispatchEvent(new CustomEvent('tl-market'));
  }
  let autoStale = true, customStale = true;

  async function context(strat, extra) {
    const s = await loadSeries(S.market.sym);
    const r = rangeFor(s);
    if (!r) throw new Error('That period is too short. Pick at least three months of prices.');
    return { series: s, strat, from: r.from, to: r.to, capital: S.market.capital, fee: S.market.fee, slip: S.market.slip, tax: taxRates(), ...extra };
  }

  /* ---------- AUTO-TUNE ---------- */
  const autoRes = new Results($('aResults'), (r) => setHero('auto', r));
  let autoResult = null, worker = null;

  function useStock(id) {
    S.auto.stratId = id; S.auto.strat = TL.clone(getStrategy(id));
    persist(); dropExam(); renderAutoControls(); drawHero(); refreshAuto();
  }
  function initAuto() {
    const sel = $('aStrat');
    strategyOptions(sel, S.auto.stratId);
    if (!S.auto.strat || S.auto.strat.id !== S.auto.stratId) { S.auto.stratId = sel.value; S.auto.strat = TL.clone(getStrategy(sel.value)); }
    sel.onchange = () => useStock(sel.value);
    const goal = $('aGoal');
    for (const [k, g] of Object.entries(TL.GOALS)) goal.append(h('option', { value: k }, g.label));
    goal.value = S.auto.goal;
    // A new way of searching needs a new search, so the old exam goes.
    const option = (el, key, num) => { el.value = S.auto[key]; el.onchange = () => { S.auto[key] = num ? +el.value : el.value; persist(); dropExam(); }; };
    option(goal, 'goal'); option($('aBudget'), 'budget', true); option($('aMinTrades'), 'minTrades', true); option($('aSplit'), 'split', true);
    $('aSplit').oninput = () => { S.auto.split = +$('aSplit').value; splitLabel(); };
    $('aRun').onclick = () => {
      if (worker) stopTuner();
      else if (autoResult) { renderExam(); setExam('auto', true); } else runTuner();
    };
    $('cRun').onclick = sendToTuner;
    $('aSave').onclick = () => attempt(async () => saveSetup(await context(TL.clone(S.auto.strat))));
    $('aLock').onclick = () => attempt(async () => lockForward(await context(TL.clone(S.auto.strat))));
    renderAutoControls();
  }
  // Run something that needs prices, and say so plainly if it can't.
  async function attempt(fn) { try { await fn(); } catch (e) { toast(e.message); } }
  function renderAutoControls() {
    const st = S.auto.strat;
    $('aStrat').value = S.auto.stratId;
    $('aDesc').textContent = st.desc || '';
    $('aRules').innerHTML = summary(st);
    dialsEditor($('aDials'), st, {
      onChange: () => { persist(); $('aRules').innerHTML = summary(st); dropExam(); debouncedAuto(); },
      editableLabels: false, allowDelete: false, rerender: renderAutoControls,
      emptyText: 'This robot has no dials, so there is nothing to search. Add dials to it in Build your own.',
    });
  }
  async function splitInfo() {
    const s = await loadSeries(S.market.sym), r = rangeFor(s);
    if (!r) return null;
    const splitIdx = r.from + Math.floor((r.to - r.from) * S.auto.split / 100);
    return { s, ...r, splitIdx };
  }
  async function splitLabel() {
    $('aSplitOut').textContent = S.auto.split + '%';
    const x = await splitInfo().catch(() => null);
    $('aSplitDates').textContent = x ? `It studies ${fmt.date(x.s.t[x.from])} to ${fmt.date(x.s.t[x.splitIdx - 1])}. Sealed: ${fmt.date(x.s.t[x.splitIdx])} to ${fmt.date(x.s.t[x.to])}.` : '';
  }
  async function refreshAuto() {
    autoStale = false;
    splitLabel();
    try { autoRes.render(await context(S.auto.strat, { title: shortName(S.auto.strat) })); $('aResults').classList.remove('hidden'); }
    catch (e) { failed('auto', $('aResults'), e); }
  }
  const debouncedAuto = debounce(refreshAuto, 250);
  // No result to show: say why where the answer would be, and don't leave an old chart up.
  function failed(tab, box, e) { box.classList.add('hidden'); setHero(tab, { error: e.message }); }

  // Forget the last search: something it depended on has changed.
  function dropExam() {
    stopTuner();
    autoResult = null; $('aExam').className = 'exam hidden'; $('aExam').innerHTML = '';
    $('aRun').textContent = 'Find better settings';
    setExam('auto', false);
  }
  function stopTuner() {
    if (!worker) return;
    worker.terminate(); worker = null;
    $('aProgress').classList.add('hidden'); $('aRun').textContent = 'Find better settings';
  }

  async function runTuner() {
    const st = S.auto.strat, tun = TL.tunables(st);
    if (!tun.length) { toast('Tick "Tune" on at least one dial first, under "Change its settings yourself".'); return; }
    let x;
    try { x = await splitInfo(); } catch (e) { toast(e.message); return; }
    if (!x) { toast('That period is too short. Pick more years.'); return; }
    if (x.splitIdx - x.from < 250 || x.to - x.splitIdx < 120) { toast('Pick more years: it needs at least a year to study and six months to seal for the exam.'); return; }
    const raw = await loadRaw(S.market.sym);
    stopTuner();
    worker = new Worker('js/tuner-worker.js');
    const prog = $('aProgress'), bar = prog.querySelector('i'), label = prog.querySelector('span');
    prog.classList.remove('hidden'); bar.style.width = '0%'; label.textContent = 'Starting…';
    $('aRun').textContent = 'Stop searching';
    const t0 = performance.now();
    const snapshot = TL.clone(st), market = TL.clone(S.market), goal = S.auto.goal;
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') { bar.style.width = (m.done / m.total * 100).toFixed(0) + '%'; label.textContent = `Tried ${m.done.toLocaleString()} of ${m.total.toLocaleString()} on the older years`; return; }
      if (m.type === 'done') {
        stopTuner();
        autoResult = { ...m, strat: snapshot, market, goal, x, secs: (performance.now() - t0) / 1000, pick: m.top[0], opened: false };
        if (!m.top.length) { autoResult = null; toast(`None of the ${m.tried.toLocaleString()} settings made at least ${S.auto.minTrades} trades in the years it studied. Try more years, or allow fewer trades.`); return; }
        $('aRun').textContent = 'Go back to the exam';
        renderExam(); setExam('auto', true);
        if (S.tab !== 'auto') TLNotice.show({ title: `The search for ${shortName(snapshot)} is done.`, body: 'Its exam is still sealed.', actions: [{ label: 'See it', run: backToExam }] });
      }
    };
    worker.onerror = (e) => { stopTuner(); toast({ title: 'The search stopped with an error.', body: e.message || '', actions: [{ label: 'Try again', run: runTuner }] }); };
    worker.postMessage({
      type: 'tune', key: S.market.sym + ':' + raw.t[raw.t.length - 1], raw: { s: raw.s, t: raw.t, o: raw.o, h: raw.h, l: raw.l, c: raw.c, v: raw.v },
      strategy: snapshot, budget: S.auto.budget, goal, minTrades: S.auto.minTrades,
      capital: market.capital, fee: market.fee, slip: market.slip,
      trainFrom: x.from, trainTo: x.splitIdx - 1, testFrom: x.splitIdx, testTo: x.to,
    });
  }

  function valuesText(st, values) {
    return Object.entries(values).map(([k, v]) => `${st.params[k] ? st.params[k].label : k}: ${v}`).join(' · ');
  }

  // Any square on the map can sit the exam, not only the top ten.
  function scoreSettings(values, score) {
    const R = autoResult, st = TL.withValues(R.strat, values), m = R.market, o = { capital: m.capital, fee: m.fee, slip: m.slip, record: false };
    const train = TL.backtest(R.x.s, st, { ...o, from: R.x.from, to: R.x.splitIdx - 1 }).metrics;
    const test = TL.backtest(R.x.s, st, { ...o, from: R.x.splitIdx, to: R.x.to }).metrics;
    return { values, score, train, test, testScore: TL.score(test, R.goal, 0) };
  }

  function renderExam() {
    const R = autoResult, { s, from, splitIdx, to } = R.x, best = R.pick, cap = R.market.capital;
    const costs = { capital: cap, fee: R.market.fee, slip: R.market.slip };
    const hold = (a, b, years) => TL.curveStats(TL.buyHoldCurve(s, a, b, cap), years, cap);
    TLExam.show($('aExam'), {
      tried: R.tried, days: s.t.subarray ? s.t.subarray(from, to + 1) : s.t.slice(from, to + 1), split: splitIdx - from, toNow: to === s.n - 1,
      robot: TL.backtest(s, TL.withValues(R.strat, best.values), { ...costs, from, to }).equity, hold: TL.buyHoldCurve(s, from, to, cap),
      train: best.train, trainHold: hold(from, splitIdx - 1, best.train.years), test: best.test, testHold: hold(splitIdx, to, best.test.years),
      original: TL.backtest(s, R.strat, { ...costs, from: splitIdx, to, record: false }).metrics,
      settings: valuesText(R.strat, best.values), opened: R.opened,
      onOpen: () => { R.opened = true; renderHeat(); }, onSeal: () => { R.opened = false; },
      onClose: () => setExam('auto', false), onKeep: keepOriginal, onUse: useNew, more: examMore,
    });
    if (R.opened) renderHeat();
  }
  const backToExam = () => { showTab('auto'); renderExam(); setExam('auto', true); };
  function freshName(base) { let n = base, k = 2; while (S.custom.some(c => c.name === n)) n = `${base} ${k++}`; return n; }
  function keepOriginal() {
    const R = autoResult, st = TL.withValues(R.strat, R.pick.values);
    delete st.builtin; st.id = newId('c'); st.name = freshName(`${shortName(R.strat)}, new settings`);
    S.custom.push(st); persist(); refreshStrategyLists(); setExam('auto', false);
    TLNotice.show({ title: 'Kept the original settings.', body: `The new ones are in My robots as "${st.name}".`, brief: true, actions: [{ label: 'Undo', run: () => { S.custom = S.custom.filter(c => c.id !== st.id); persist(); refreshStrategyLists(); backToExam(); } }] });
  }
  function useNew() {
    const R = autoResult, before = TL.clone(S.auto.strat);
    for (const [k, v] of Object.entries(R.pick.values)) if (S.auto.strat.params[k]) S.auto.strat.params[k].v = v;
    persist(); renderAutoControls(); setExam('auto', false); refreshAuto();
    TLNotice.show({ title: `${shortName(R.strat)} now uses the new settings.`, body: valuesText(R.strat, R.pick.values), brief: true, actions: [{ label: 'Undo', run: () => { S.auto.strat = before; persist(); renderAutoControls(); refreshAuto(); backToExam(); } }] });
  }
  // What sits under an opened exam: other things to do with it, and everything the search tried.
  function examMore(el) {
    const R = autoResult, G = TL.GOALS[R.goal], tun = TL.tunables(R.strat), { s, splitIdx, to } = R.x, cap = R.market.capital;
    const testBH = TL.curveStats(TL.buyHoldCurve(s, splitIdx, to, cap), R.pick.test.years, cap), bar = G.get(testBH);
    const beat = R.top.filter(r => r.test && G.get(r.test) > bar).length, winner = () => TL.withValues(R.strat, R.pick.values);
    el.innerHTML = `
      <details class="fold"><summary>What else can I do with it?</summary><div class="btns">
        <button class="btn" data-do="open">Open it in Build your own</button>
        <button class="btn" data-do="save">Save this result to My robots</button>
        <button class="btn" data-do="lock">Test it on days that haven't happened yet</button>
        <button class="btn" data-do="again">Search again</button></div></details>
      <details class="fold"><summary>The ten best, and how each did in the exam</summary>
        <p class="hint">${beat} of these ${R.top.length} beat holding in the exam on ${esc(G.short)} (holding scored ${G.fmt(bar)}). If most do, that is a better sign than one lucky winner. Pick a row to see its exam.</p>
        <div class="tbl-wrap"><table class="data"><thead><tr><th>#</th><th class="l">${esc(tun.map(t => t.label).join(' · '))}</th><th>Studied</th><th>Exam</th><th>Exam growth a year</th></tr></thead><tbody>
        ${R.top.map((r, k) => `<tr class="pick${r === R.pick ? ' sel' : ''}"><td><button class="linky" data-k="${k}" aria-label="Show number ${k + 1}">${k + 1}</button></td><td class="l">${esc(tun.map(t => r.values[t.key]).join(' · '))}</td><td>${G.fmt(r.score)}</td><td class="${r.testScore > bar ? 'up' : 'down'}">${G.fmt(r.testScore)}</td><td>${fmt.pct(r.test.cagr)}</td></tr>`).join('')}
        </tbody></table></div></details>
      <details class="fold"><summary>A map of every setting it tried</summary>
        <p class="hint">Each square is one combination, shaded by its score on the years it studied. The ringed square won. A broad dark area is a good sign. One dark square among pale ones is probably luck. It tried ${R.tried.toLocaleString()} ${R.grid ? '(every combination)' : `of ${R.total.toLocaleString()} possible combinations, picked at random`} in ${R.secs.toFixed(1)} seconds.</p>
        <div class="heat-ctl" id="heatCtl"></div><div id="heat"></div></details>`;
    el.querySelectorAll('tr.pick').forEach((tr, k) => { tr.onclick = () => { R.pick = R.top[k]; renderExam(); $('aExam').scrollIntoView({ block: 'start' }); }; });
    const on = (k, fn) => { el.querySelector(`[data-do=${k}]`).onclick = fn; };
    on('open', () => { const st = winner(); openInBuilder(st, st.builtin ? null : st.id); });
    on('save', () => attempt(async () => saveSetup(await context(winner()))));
    on('lock', () => attempt(async () => lockForward(await context(winner()))));
    on('again', () => { dropExam(); runTuner(); });
  }

  function renderHeat() {
    const R = autoResult, tun = TL.tunables(R.strat), ctl = $('heatCtl'), G = TL.GOALS[R.goal];
    if (!R.heat) R.heat = { x: tun[0] && tun[0].key, y: tun[1] ? tun[1].key : null };
    if (!ctl) return;
    ctl.innerHTML = '';
    if (tun.length >= 2) {
      const mk = (which) => { const sel = h('select', { 'aria-label': which + ' axis' }); tun.forEach(t => sel.append(h('option', { value: t.key }, t.label))); sel.value = R.heat[which]; sel.onchange = () => { R.heat[which] = sel.value; renderHeat(); }; return sel; };
      ctl.append('Across:', mk('x'), 'Up:', mk('y'));
    }
    const xAx = R.axes.find(a => a.key === R.heat.x), yAx = R.heat.y ? R.axes.find(a => a.key === R.heat.y) : { key: null, vals: ['all'] };
    const cells = new Map();
    for (const r of R.all) {
      const k = r.values[xAx.key] + '|' + (yAx.key ? r.values[yAx.key] : 'all');
      const prev = cells.get(k);
      if (prev == null || r.score > prev || (!Number.isFinite(prev) && Number.isFinite(r.score))) cells.set(k, r.score);
    }
    const best = R.top[0];
    heatmap($('heat'), {
      xAxis: { key: xAx.key, label: R.strat.params[xAx.key].label, vals: xAx.vals },
      yAxis: { key: yAx.key, label: yAx.key ? R.strat.params[yAx.key].label : '', vals: yAx.vals },
      cells, fmt: G.fmt, best: best && { x: best.values[xAx.key], y: yAx.key ? best.values[yAx.key] : 'all' },
      onPick: (xv, yv) => {
        let pick = null;
        for (const r of R.all) if (r.values[xAx.key] === xv && (!yAx.key || r.values[yAx.key] === yv) && (!pick || r.score > pick.score)) pick = r;
        if (pick) { R.pick = scoreSettings(pick.values, pick.score); renderExam(); $('aExam').scrollIntoView({ block: 'start' }); }
      },
    });
  }

  /* ---------- BUILD YOUR OWN ---------- */
  const customRes = new Results($('cResults'), (r) => setHero('custom', r));
  function initCustom() {
    if (!S.edit.strat) {
      const st = TL.clone(TL.RECIPES[0]);
      delete st.builtin; st.name = shortName(st) + ', my version'; st.id = 'c' + Date.now().toString(36);
      S.edit = { strat: st, sourceId: null };
    }
    renderBuilder();
  }
  function renderBuilder() {
    const el = $('builder'), st = S.edit.strat;
    el.innerHTML = '';
    const isCustom = S.custom.some(c => c.id === S.edit.sourceId);
    const open = h('select', { 'aria-label': 'Open a strategy' });
    open.append(h('option', { value: '' }, 'Open…'));
    const g1 = h('optgroup', { label: 'Start from a built-in' }); TL.RECIPES.forEach(r => g1.append(h('option', { value: 'r:' + r.id }, r.name)));
    open.append(g1);
    if (S.custom.length) { const g2 = h('optgroup', { label: 'My robots' }); S.custom.forEach(r => g2.append(h('option', { value: 'c:' + r.id }, r.name))); open.append(g2); }
    open.append(h('option', { value: 'blank' }, 'A blank robot'));
    open.onchange = () => {
      const v = open.value;
      if (v === 'blank') openInBuilder(TL.blankStrategy(), null);
      else if (v.startsWith('r:')) { const r = TL.clone(getStrategy(v.slice(2))); openInBuilder(r, null); }
      else if (v.startsWith('c:')) openInBuilder(TL.clone(getStrategy(v.slice(2))), v.slice(2));
    };
    const name = h('input', { value: st.name, 'aria-label': 'Robot name' });
    name.oninput = () => { st.name = name.value; persist(); drawHero(); };
    el.append(h('div', { class: 'b-head' },
      h('label', { class: 'fld' }, h('span', {}, 'Name'), name),
      h('label', { class: 'fld', style: 'flex:0 1 170px' }, h('span', {}, 'Open another'), open)));
    const status = h('p', { class: 'hint' }, isCustom ? 'One of your saved robots. Changes stay in this browser; press Save changes to update it.' : st.builtin ? `A copy of "${st.name}". Save it to keep your version.` : 'A new robot. Save it to keep it.');
    el.append(status);
    el.append(h('div', { class: 'btns' },
      h('button', { class: 'btn primary', onclick: () => saveAlgorithm() }, isCustom ? 'Save changes' : 'Save to My robots'),
      isCustom ? h('button', { class: 'btn', onclick: () => saveAlgorithm(true) }, 'Save as a copy') : null,
      isCustom ? h('button', { class: 'btn', onclick: () => remove('custom', S.edit.sourceId) }, 'Delete') : null));
    const sum = h('div', { class: 'rules-plain', style: 'margin-top:12px' });
    sum.innerHTML = summary(st);
    el.append(sum);
    const body = h('div', {});
    el.append(body);
    renderBody(body, st, (quiet) => { persist(); sum.innerHTML = summary(st); if (!quiet) debouncedCustom(); });
    el.append(h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: () => attempt(async () => saveSetup(await context(TL.clone(st)))) }, 'Save this result'),
      h('button', { class: 'btn', onclick: () => attempt(async () => lockForward(await context(TL.clone(st)))) }, 'Test it on days that haven\'t happened yet')));
  }
  // For the few things that can't be undone.
  function confirmBtn(label, ask, fn, cls = 'btn') {
    const b = h('button', { class: cls }, label);
    let armed = false, t;
    b.onclick = () => {
      if (armed) { clearTimeout(t); fn(); return; }
      armed = true; b.textContent = ask;
      t = setTimeout(() => { armed = false; b.textContent = label; }, 3000);
    };
    return b;
  }
  function openInBuilder(st, sourceId) {
    delete st.builtin;
    if (!sourceId && TL.RECIPES.some(r => r.id === st.id)) { st.name = shortName(st) + ', my version'; st.id = 'c' + Date.now().toString(36); st.builtin = false; }
    S.edit = { strat: st, sourceId };
    persist();
    showTab('custom');
    renderBuilder();
    refreshCustom();
  }
  const newId = (kind) => kind + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  function saveAlgorithm(asCopy) {
    const st = TL.clone(S.edit.strat);
    delete st.builtin;
    const idx = S.custom.findIndex(c => c.id === S.edit.sourceId);
    if (idx >= 0 && !asCopy) {
      const before = S.custom[idx];
      S.custom[idx] = st;
      TLNotice.show({ title: `Saved your changes to "${st.name}".`, brief: true, actions: [{ label: 'Undo', run: () => { const k = S.custom.findIndex(c => c.id === before.id); if (k >= 0) S.custom[k] = before; openInBuilder(TL.clone(before), before.id); refreshStrategyLists(); } }] });
    } else {
      st.id = newId('c');
      if (asCopy) st.name += ' (copy)';
      S.custom.push(st); S.edit.sourceId = st.id; S.edit.strat.id = st.id; S.edit.strat.name = st.name;
      TLNotice.show({ title: `"${st.name}" is in My robots.`, body: 'You can now pick it on the Test page and in Live.', brief: true, actions: [{ label: 'See it', run: () => showTab('saved') }] });
    }
    persist(); renderBuilder(); refreshStrategyLists(); drawHero();
  }
  // The search works on the One stock page, so take the robot there and start.
  function sendToTuner() {
    const st = TL.clone(S.edit.strat);
    if (!TL.tunables(st).length) { toast('Make at least one number a dial and tick "Tune" first.'); return; }
    if (!S.custom.some(c => c.id === S.edit.sourceId)) saveAlgorithm();
    S.auto.stratId = S.edit.sourceId; S.auto.strat = TL.clone(S.edit.strat);
    persist(); dropExam();
    strategyOptions($('aStrat'), S.auto.stratId); renderAutoControls();
    autoStale = true;
    showTab('auto');
    runTuner();
  }
  async function refreshCustom() {
    customStale = false;
    try { customRes.render(await context(S.edit.strat, { title: S.edit.strat.name })); $('cResults').classList.remove('hidden'); }
    catch (e) { failed('custom', $('cResults'), e); }
  }
  const debouncedCustom = debounce(refreshCustom, 250);
  function refreshStrategyLists() {
    strategyOptions($('aStrat'), S.auto.stratId);
    document.dispatchEvent(new CustomEvent('tl-strategies'));
  }

  /* ---------- setups + forward tests ---------- */
  function snapshotOf(ctx) {
    const res = TL.backtest(ctx.series, ctx.strat, ctx);
    const m = res.metrics;
    return {
      sym: ctx.series.sym, strat: TL.clone(ctx.strat),
      fromDay: ctx.series.t[res.from], toDay: ctx.series.t[res.to],
      capital: ctx.capital, fee: ctx.fee, slip: ctx.slip,
      metrics: { cagr: m.cagr, totalReturn: m.totalReturn, maxDD: m.maxDD, sharpe: m.sharpe, trades: m.trades, winRate: m.winRate, bhCagr: m.bhCagr, bhReturn: m.bhReturn },
    };
  }
  function addSetup(x) {
    x = { id: newId('s'), savedAt: new Date().toISOString(), ...x };
    S.setups.unshift(x); persist();
    if (S.tab === 'saved') renderSaved();
    TLNotice.show({ title: `"${x.name}" is in My robots.`, brief: true, actions: [
      { label: 'Undo', run: () => { S.setups = S.setups.filter(y => y.id !== x.id); persist(); if (S.tab === 'saved') renderSaved(); } },
      ...(S.tab === 'saved' ? [] : [{ label: 'See it', run: () => showTab('saved') }])] });
  }
  function saveSetup(ctx) {
    const snap = snapshotOf(ctx);
    addSetup({ name: `${shortName(ctx.strat)} on ${snap.sym}`, ...snap });
  }
  function savePortfolioSetup(strat, U, r, bench) {
    const m = r.metrics, b = bench.spy.metrics;
    addSetup({
      kind: 'portfolio', name: shortName(strat), sym: 'Portfolio',
      strat: TL.clone(strat), fromDay: U.cal.t[r.from], toDay: U.cal.t[r.to], capital: S.market.capital, fee: S.market.fee, slip: S.market.slip,
      metrics: { cagr: m.cagr, totalReturn: m.totalReturn, maxDD: m.maxDD, sharpe: m.sharpe, trades: m.trades, winRate: 0, bhCagr: b.cagr, bhReturn: b.totalReturn },
    });
  }
  function addForward(x) {
    x = { id: newId('f'), lockedAt: new Date().toISOString(), ...x };
    S.forward.unshift(x); persist();
    document.dispatchEvent(new CustomEvent('tl-forward'));
    TLNotice.show({ title: `${x.name} is locked in.`, body: `Its settings are frozen. It gets a score for every trading day after ${fmt.date(x.lockedDay)}.`, brief: true, actions: [
      { label: 'Undo', run: () => { S.forward = S.forward.filter(y => y.id !== x.id); persist(); document.dispatchEvent(new CustomEvent('tl-forward')); } },
      { label: 'See it in Live', run: () => showTab('live') }] });
  }
  async function lockForwardPortfolio(strat, capital = S.market.capital, fee = S.market.fee, slip = S.market.slip) {
    const spy = await loadSeries('SPY');
    addForward({ kind: 'portfolio', name: shortName(strat), sym: 'Portfolio', strat: TL.clone(strat), lockedDay: spy.t[spy.n - 1], capital, fee, slip });
  }
  function lockForward(ctx) {
    const s = ctx.series;
    addForward({ name: `${shortName(ctx.strat)} on ${s.sym}`, sym: s.sym, strat: TL.clone(ctx.strat), lockedDay: s.t[s.n - 1], capital: ctx.capital, fee: ctx.fee, slip: ctx.slip });
  }

  /* ---------- deleting, with a way back ---------- */
  // kind is the list it lives in: setups, custom, portfolios or forward.
  const longDate = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  function listChanged(kind) {
    persist();
    if (kind === 'custom') {
      if (!getStrategy(S.auto.stratId)) useStock('shield');
      if (S.edit.sourceId && !S.custom.some(c => c.id === S.edit.sourceId)) S.edit.sourceId = null;
      renderBuilder(); refreshStrategyLists();
    }
    if (kind === 'portfolios') document.dispatchEvent(new CustomEvent('tl-strategies'));
    if (kind === 'forward') document.dispatchEvent(new CustomEvent('tl-forward'));
    if (S.tab === 'saved') renderSaved();
  }
  function remove(kind, id) {
    const index = S[kind].findIndex(x => x.id === id);
    if (index < 0) return;
    const [item] = S[kind].splice(index, 1), gone = { kind, item, index, at: Date.now() };
    S.bin.unshift(gone);
    listChanged(kind);
    TLNotice.show({ title: `"${item.name}" is deleted.`, body: `You can bring it back until ${longDate(gone.at + BIN_DAYS * 864e5)}.`, actions: [{ label: 'Undo', run: () => restore(gone) }] });
  }
  function restore(gone) {
    S.bin = S.bin.filter(b => b !== gone);
    if (!S[gone.kind].some(x => x.id === gone.item.id)) S[gone.kind].splice(Math.min(gone.index, S[gone.kind].length), 0, gone.item);
    listChanged(gone.kind);
    toast({ title: `"${gone.item.name}" is back.`, body: 'Same settings, same results. Nothing was lost.' });
  }
  // The builder's rules and dials use the same block.
  document.addEventListener('tl-removed', (e) => TLNotice.show({ title: e.detail.title, brief: true, actions: [{ label: 'Undo', run: e.detail.undo }] }));

  /* ---------- SAVED ---------- */
  let compareChart = null, checked = new Set();
  const row = (main, sub, ...acts) => h('div', { class: 'row' }, h('div', { class: 'row-text' }, main, h('span', { class: 'row-sub' }, sub)), h('div', { class: 'btns' }, ...acts));
  const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  function renderSaved() {
    const list = $('sList'), n = S.setups.length;
    checked = new Set([...checked].filter(id => S.setups.some(x => x.id === id)));
    list.innerHTML = '';
    $('sTitle').textContent = n ? count(n, 'saved robot') : 'My robots';
    if (!n) renderStarters(list);
    else if (n > 1) list.append(h('p', { class: 'hint' }, 'Tick up to five to compare them side by side.'));
    for (const x of S.setups) {
      const m = x.metrics, nm = h('input', { class: 'name', value: x.name, 'aria-label': 'Name' });
      nm.onchange = () => { x.name = nm.value.trim() || x.name; nm.value = x.name; persist(); renderCompare(); };
      const cb = h('input', { type: 'checkbox', 'aria-label': 'Compare ' + x.name });
      cb.checked = checked.has(x.id);
      cb.onchange = () => { if (cb.checked) { if (checked.size >= 5) { cb.checked = false; toast('Compare up to five at a time.'); return; } checked.add(x.id); } else checked.delete(x.id); renderCompare(); };
      const what = x.kind === 'portfolio' ? `Portfolio of ${x.strat.assets.length}` : placeName(x.sym).replace(/^the /, '');
      const r = row(n > 1 ? h('span', { class: 'pick-name' }, h('label', { class: 'tick' }, cb), nm) : nm,
        `${what}, ${fmt.year(x.fromDay)} to ${fmt.year(x.toDay)}. ${fmt.pct(m.cagr).replace('+', '')} a year, holding made ${fmt.pct(m.bhCagr).replace('+', '')}. Worst drop ${fmt.pctPlain(m.maxDD, 0)}.`,
        h('button', { class: 'btn', onclick: () => openSetup(x) }, 'Open'),
        h('button', { class: 'btn', onclick: () => attempt(() => forwardFromSetup(x)) }, 'Forward test'),
        h('button', { class: 'btn', onclick: () => remove('setups', x.id) }, 'Delete'));
      list.append(r);
    }
    renderCompare();
    renderAlgos();
    renderBin();
  }
  async function forwardFromSetup(x) {
    if (x.kind === 'portfolio') return lockForwardPortfolio(x.strat, x.capital, x.fee, x.slip);
    lockForward({ series: await loadSeries(x.sym), strat: x.strat, capital: x.capital, fee: x.fee, slip: x.slip });
  }
  // Nothing saved: three good ones to start from, one press each.
  const STARTERS = [['shield', 'Steps out of big drops'], ['trend', 'Buys what is rising, sells when it turns'], ['pf-balanced', 'Stocks, bonds and gold together']];
  function renderStarters(el) {
    el.append(h('p', { class: 'lede' }, S.bin.some(b => b.kind === 'setups') ? 'That was your last saved robot. Start again from one of these.' : 'Nothing saved yet. Start with one of these, or save any robot you test.'));
    for (const [id, line] of STARTERS) {
      const st = getStrategy(id) || TL.PORTFOLIOS.find(p => p.id === id);
      el.append(row(h('b', {}, shortName(st)), line, h('button', { class: 'btn', 'aria-label': 'Save ' + shortName(st), onclick: () => attempt(() => saveStarter(st)) }, 'Save')));
    }
  }
  async function saveStarter(st) {
    if (st.type !== 'portfolio') return saveSetup(await context(TL.clone(st)));
    const U = await loadUniverse(pfSyms(st)), r = pfRange(U, st), m = S.market;
    if (!r) throw new Error('The years picked on the Test page are too short for this portfolio. Pick more years there.');
    const res = TL.backtestPortfolio(U, st, { ...r, capital: m.capital, fee: m.fee, slip: m.slip, tax: taxRates() });
    savePortfolioSetup(st, U, res, pfBenchmarks(U, res.from, res.to, m.capital, m.fee, m.slip));
  }
  function renderBin() {
    $('sBinPart').classList.toggle('hidden', !S.bin.length);
    const el = $('sBin'); el.innerHTML = '';
    for (const b of S.bin) el.append(row(h('b', {}, b.item.name), `${b.kind === 'forward' ? 'Forward test. ' : ''}Gone for good on ${longDate(b.at + BIN_DAYS * 864e5)}.`, h('button', { class: 'btn', onclick: () => restore(b) }, 'Bring it back')));
  }
  function openSetup(x) {
    Object.assign(S.market, { sym: x.kind === 'portfolio' ? S.market.sym : x.sym, period: 'custom', start: TL.dayToISO(x.fromDay), end: TL.dayToISO(x.toDay), capital: x.capital, fee: x.fee, slip: x.slip });
    $('mSym').value = S.market.sym; $('mPeriod').value = 'custom'; $('mStart').value = S.market.start; $('mEnd').value = S.market.end;
    $('mFee').value = x.fee; $('mSlip').value = x.slip;
    $('mStartWrap').classList.remove('hidden'); $('mEndWrap').classList.remove('hidden');
    const st = TL.clone(x.strat);
    persist(); autoStale = true; customStale = true;
    if (x.kind === 'portfolio') { document.dispatchEvent(new CustomEvent('tl-open-portfolio', { detail: st })); showTab('portfolio'); return; }
    openInBuilder(st, null);
  }
  async function renderCompare() {
    const card = $('sCompareCard');
    const picks = S.setups.filter(x => checked.has(x.id));
    card.classList.toggle('hidden', !picks.length);
    if (!picks.length) return;
    if (!compareChart) compareChart = lineChart($('sChart'), $('sLegend'));
    const lines = [], rows = [];
    for (const x of picks) {
      if (x.kind === 'portfolio') {
        const U = await loadUniverse(pfSyms(x.strat));
        const from = Math.max(TL.WARM, TL.indexOnOrAfter(U.cal, x.fromDay)), to = Math.min(U.cal.n - 1, TL.indexOnOrAfter(U.cal, x.toDay + 1) - 1);
        const res = TL.backtestPortfolio(U, x.strat, { from, to, capital: 10000, fee: x.fee, slip: x.slip });
        const bh = pfBenchmarks(U, from, to, 10000, x.fee, x.slip).spy.metrics;
        lines.push({ label: x.name, pts: Array.from(res.equity, (v, i) => ({ time: TLCharts.T(U.cal.t[from + i]), value: v })) });
        rows.push({ x, m: { ...res.metrics, bhCagr: bh.cagr, winRate: NaN } });
        continue;
      }
      const s = await loadSeries(x.sym);
      const from = Math.max(1, TL.indexOnOrAfter(s, x.fromDay)), to = Math.min(s.n - 1, TL.indexOnOrAfter(s, x.toDay + 1) - 1);
      const res = TL.backtest(s, x.strat, { from, to, capital: 10000, fee: x.fee, slip: x.slip });
      lines.push({ label: `${x.name}`, pts: Array.from(res.equity, (v, i) => ({ time: TLCharts.T(s.t[from + i]), value: v })) });
      rows.push({ x, m: res.metrics });
    }
    compareChart.set(lines);
    const r = (label, f) => `<tr><th class="l">${label}</th>${rows.map(y => `<td>${f(y.m, y.x)}</td>`).join('')}</tr>`;
    $('sTable').innerHTML = `<div class="tbl-wrap" style="margin-top:12px"><table class="data"><thead><tr><th class="l"></th>${rows.map(y => `<th>${esc(y.x.name)}</th>`).join('')}</tr></thead><tbody>
      ${r('What', (m, x) => x.kind === 'portfolio' ? esc(x.strat.assets.join(', ')) : x.sym)}${r('Years', (m, x) => `${fmt.year(x.fromDay)}–${fmt.year(x.toDay)}`)}
      ${r('$10,000 became', m => fmt.money(m.final))}${r('Growth per year', m => fmt.pct(m.cagr))}${r('Just holding / yr', m => fmt.pct(m.bhCagr))}
      ${r('Worst drop', m => fmt.pctPlain(m.maxDD))}${r('Smoothness (Sharpe)', m => fmt.num(m.sharpe))}${r('Trades', m => m.trades)}
      </tbody></table></div>`;
  }
  function renderAlgos() {
    const el = $('sAlgos');
    el.innerHTML = '';
    if (!S.custom.length && !S.portfolios.length) {
      el.append(row(h('b', {}, 'None yet'), 'Write your own buy and sell rules from simple building blocks.', h('button', { class: 'btn', 'data-go': 'custom' }, 'Build one')));
      return;
    }
    for (const c of S.portfolios) el.append(row(h('b', {}, c.name), `Portfolio of ${c.assets.join(', ')}`,
      h('button', { class: 'btn', onclick: () => { document.dispatchEvent(new CustomEvent('tl-open-portfolio', { detail: TL.clone(c) })); showTab('portfolio'); } }, 'Open'),
      h('button', { class: 'btn', onclick: () => remove('portfolios', c.id) }, 'Delete')));
    for (const c of S.custom) el.append(row(h('b', {}, c.name), `${count(Object.keys(c.params).length, 'dial')}, ${count(c.buy.rules.length, 'buy rule')}, ${count(c.sell.rules.length, 'sell rule')}`,
      h('button', { class: 'btn', onclick: () => openInBuilder(TL.clone(c), c.id) }, 'Open'),
      h('button', { class: 'btn', onclick: () => remove('custom', c.id) }, 'Delete')));
  }
  function downloadBackup() {
    const blob = new Blob([JSON.stringify({ app: 'trading-lab', version: 2, custom: S.custom, portfolios: S.portfolios, setups: S.setups, forward: S.forward }, null, 1)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `trading-lab-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a); a.click(); a.remove();
  }
  $('sExport').onclick = downloadBackup;
  $('sImport').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const KINDS = ['custom', 'portfolios', 'setups', 'forward'], before = Object.fromEntries(KINDS.map(k => [k, S[k]]));
    const changed = () => KINDS.forEach(listChanged);
    try {
      const d = JSON.parse(await f.text());
      if (!d || d.app !== 'trading-lab') throw new Error('not a backup');
      let added = 0;
      for (const k of KINDS) { const ids = new Set(S[k].map(x => x.id)), extra = (d[k] || []).filter(x => !ids.has(x.id)); added += extra.length; S[k] = S[k].concat(extra); }
      changed();
      if (!added) toast('Everything in that backup is already here.');
      else TLNotice.show({ title: `Added ${count(added, 'thing')} from your backup.`, body: 'What you already had was left alone.', actions: [{ label: 'Undo', run: () => { Object.assign(S, before); changed(); } }] });
    } catch (err) { toast({ title: "That file isn't a Trading Lab backup.", body: 'Pick the .json file that "Download a backup" made. Nothing here was changed.' }); }
    e.target.value = '';
  };

  /* ---------- boot ---------- */
  tabHooks.auto = () => { if (autoStale) refreshAuto(); };
  tabHooks.custom = () => { if (customStale) refreshCustom(); };
  tabHooks.saved = renderSaved;

  function start(m) {
    manifest = m;
    stampPrices();
    initMarket(); initAuto(); initCustom();
    window.TLApp.ready = true;
    document.dispatchEvent(new CustomEvent('tl-ready'));
    showTab(S.tab || 'auto');
  }
  async function boot() {
    let m;
    try { m = await fetchJSON('data/manifest.json', { cache: 'no-cache' }); } catch (e) {
      $('dataStamp').textContent = "The prices didn't load.";
      noConnection();
      return;
    }
    start(m);
    // fetchJSON ran before the date was known, so say it again with the date in it.
    if (TLNotice.has('net')) noConnection();
  }
  // Keeps a copy of the page and prices for when there is no connection (sw.js).
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* works without it, just not offline */ });

  tabHooks.portfolio = () => document.dispatchEvent(new CustomEvent('tl-show-portfolio'));
  tabHooks.live = () => document.dispatchEvent(new CustomEvent('tl-show-live'));
  window.TLApp = {
    S, persist, toast, loadSeries, loadRaw, metaOf, getStrategy, allStrategies, lockForward, lockForwardPortfolio, savePortfolioSetup, confirmBtn, remove, attempt, shortName, setHero, setExam, failed, newId,
    loadUniverse, pfSyms, pfRange, pfBenchmarks, taxRates, debounce, showTab, get manifest() { return manifest; }, isoToDay,
  };
  boot();
})();
