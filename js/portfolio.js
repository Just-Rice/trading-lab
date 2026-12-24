/* The portfolio half of the Test page: hold a mix of funds, or rotate between them, and test it fairly. */
(function () {
  'use strict';
  const A = window.TLApp;
  const { lineChart, luckPanel, fmt, esc, css, SLOTS, T } = window.TLCharts;
  const { h, dialsEditor } = window.TLBuilder;
  const $ = (id) => document.getElementById(id);
  const S = A.S;

  const FUND_GROUPS = ['Index funds', 'International', 'Bonds', 'Gold & commodities', 'Real estate', 'Sector funds', 'Leveraged funds', 'Long history (since 1926)'];
  const SAFE_CHOICES = [['SHY', 'Short-term bonds (SHY)'], ['BIL', 'Treasury bills (BIL)'], ['IEF', 'Medium-term bonds (IEF)'], ['AGG', 'Total bond market (AGG)'], ['cash', 'Cash (earns nothing)']];
  const MODES = {
    fixed: 'Fixed mix: always holds the same shares of each fund, topped back up every month.',
    trend: 'Trend-protected: like a fixed mix, but each fund steps aside into the safe fund while its price is below its long-term average.',
    momentum: 'Momentum rotation: each month, holds the funds that have risen most recently.',
    leverage: 'Boost with leverage: holds up to 2x the S&P 500 while it is trending up (a mix of the S&P 500 fund and a 2x fund), and T-bills when it is not.',
  };
  const allPf = () => [...TL.PORTFOLIOS, ...S.portfolios];
  const getPf = (id) => allPf().find(p => p.id === id);
  const nameOf = (sym) => { const m = A.metaOf(sym); return m ? m.n : sym; };

  let current = null, stale = true, pfResult = null, worker = null, chart = null, stripRedraw = null, stripTheme = null;

  /* ---------- controls ---------- */
  function fillSelect() {
    const sel = $('pStrat');
    sel.innerHTML = '';
    const g0 = h('optgroup', { label: 'Boost with leverage (riskier)' }), g1 = h('optgroup', { label: 'Mixes and rotation' });
    TL.PORTFOLIOS.forEach(p => (p.mode === 'leverage' ? g0 : g1).append(h('option', { value: p.id }, p.name)));
    sel.append(g1, g0);
    if (S.portfolios.length) { const g2 = h('optgroup', { label: 'My robots' }); S.portfolios.forEach(p => g2.append(h('option', { value: p.id }, p.name))); sel.append(g2); }
    sel.value = getPf(S.pf.stratId) ? S.pf.stratId : 'pf-balanced';
  }
  function useStrategy(st, id) {
    S.pf.stratId = id || st.id; S.pf.strat = TL.clone(st);
    A.persist(); dropExam();
    fillSelect(); renderControls(); refresh();
  }

  function renderControls() {
    const st = S.pf.strat;
    $('pDesc').textContent = st.desc || describe(st);
    // A fixed mix has nothing to search, so don't offer the exam.
    $('pRun').classList.toggle('hidden', st.mode === 'fixed'); $('pFixedNote').classList.toggle('hidden', st.mode !== 'fixed');
    const ed = $('pEditor');
    ed.innerHTML = '';
    const changed = () => { st.desc = ''; $('pDesc').textContent = describe(st); A.persist(); dropExam(); debouncedRefresh(); };

    const name = h('input', { value: st.name, 'aria-label': 'Portfolio name' });
    name.oninput = () => { st.name = name.value; A.persist(); };
    ed.append(h('label', { class: 'fld' }, h('span', {}, 'Name'), name));

    const mode = h('select', { 'aria-label': 'How it decides' }, ...Object.keys(MODES).map(k => h('option', { value: k }, { fixed: 'Fixed mix', trend: 'Trend-protected mix', momentum: 'Momentum rotation', leverage: 'Boost with leverage' }[k])));
    mode.value = st.mode;
    mode.onchange = () => {
      const prev = st.mode; st.mode = mode.value;
      if (st.mode === 'leverage' && prev !== 'leverage') Object.assign(st, TL.clone(TL.PORTFOLIOS.find(p => p.id === 'lev-gentle')), { id: st.id, name: st.name, builtin: st.builtin });
      else if (prev === 'leverage' && st.mode !== 'leverage') { st.assets = ['SPY', 'IEF', 'GLD']; st.weights = { SPY: 50, IEF: 35, GLD: 15 }; st.safe = 'SHY'; st.rebalance = 'monthly'; }
      if (st.mode !== 'momentum' && !st.weights) st.weights = {};
      changed(); renderControls();
    };
    ed.append(h('label', { class: 'fld' }, h('span', {}, 'How it decides'), mode), h('p', { class: 'hint' }, MODES[st.mode]));
    if (st.mode === 'leverage') { renderLeverage(ed, st, changed); return; }

    // Funds to choose from
    ed.append(h('h3', { class: 'sub' }, st.mode === 'momentum' ? 'Funds it can choose from' : 'Funds it holds'));
    const groups = h('div', { class: 'asset-groups' });
    const tickers = A.manifest.tickers;
    const addGroup = (label, list, note) => {
      const chips = h('div', { class: 'chips' });
      // Chips show only tickers; spell out the chosen funds' names, since hover titles never show on touch.
      const names = h('p', { class: 'chip-names' });
      const showNames = () => { names.textContent = list.filter(t => st.assets.includes(t.s)).map(t => t.s + ': ' + t.n).join(' · '); names.hidden = !names.textContent; };
      for (const t of list) {
        const cb = h('input', { type: 'checkbox', 'aria-label': t.s + ': ' + t.n });
        cb.checked = st.assets.includes(t.s);
        const chip = h('label', { class: 'chip' + (cb.checked ? ' on' : ''), title: t.n }, cb, t.s);
        cb.onchange = () => {
          if (cb.checked) { st.assets.push(t.s); if (st.weights && st.mode !== 'momentum') st.weights[t.s] = st.weights[t.s] || 10; }
          else { st.assets = st.assets.filter(x => x !== t.s); if (st.weights) delete st.weights[t.s]; }
          chip.classList.toggle('on', cb.checked); showNames(); changed(); renderWeights();
        };
        chips.append(chip);
      }
      showNames();
      const g = h('div', { class: 'asset-group' }, h('h4', {}, label), chips, names);
      if (note) g.append(h('p', { class: 'warnline' }, note));
      return g;
    };
    for (const g of FUND_GROUPS) { const list = tickers.filter(t => t.g === g); if (list.length) groups.append(addGroup(g, list)); }
    const stocks = tickers.filter(t => !FUND_GROUPS.includes(t.g));
    const sd = h('details', { class: 'fold' }, h('summary', {}, `Individual stocks (${stocks.length})`));
    sd.append(addGroup('Stocks', stocks, 'Careful: these are today\'s big successful companies, so any test that includes them looks better than it would have in real time.'));
    groups.append(sd);
    ed.append(groups);

    // Weights for fixed and trend mixes
    const wbox = h('div', { class: 'weights', id: 'pWeights' });
    ed.append(wbox);
    function renderWeights() {
      wbox.innerHTML = '';
      if (st.mode === 'momentum') return;
      st.weights = st.weights || {};
      wbox.append(h('h3', { class: 'sub' }, 'How much of each (%)'));
      let total = 0;
      for (const sym of st.assets) {
        const inp = h('input', { type: 'number', min: 0, step: 5, value: st.weights[sym] != null ? st.weights[sym] : '', placeholder: 'equal', 'aria-label': 'Weight for ' + sym });
        inp.oninput = () => { const v = parseFloat(inp.value); if (Number.isFinite(v) && v >= 0) st.weights[sym] = v; else delete st.weights[sym]; totalEl.textContent = totalText(); changed(); };
        total += +st.weights[sym] || 0;
        wbox.append(h('div', { class: 'weight-row' }, h('span', {}, h('b', {}, sym), ' ', h('span', { class: 'muted' }, nameOf(sym))), inp));
      }
      const totalText = () => { const t = st.assets.reduce((a, x) => a + (+st.weights[x] || 0), 0); return t ? `Total ${t}%${Math.abs(t - 100) > 0.01 ? ' (scaled to 100% when it runs)' : ''}` : 'All blank: split evenly'; };
      const totalEl = h('span', { class: 'muted' }, totalText());
      wbox.append(h('div', { class: 'btns' }, totalEl, h('button', { class: 'btn sm', onclick: () => { st.assets.forEach(x => { st.weights[x] = +(100 / st.assets.length).toFixed(1); }); changed(); renderWeights(); } }, 'Split evenly')));
    }
    renderWeights();

    // Momentum and trend settings
    if (st.mode === 'momentum') {
      const topIn = h('input', { type: 'number', min: 1, max: 10, step: 1, value: TL.val(st, st.top), style: 'width:80px' });
      topIn.oninput = () => { const v = Math.round(+topIn.value); if (v >= 1) { setNum(st, 'top', v); changed(); } };
      const look = h('select', {}, h('option', { value: 'blend' }, 'Average of 1, 3, 6 and 12 months'), h('option', { value: '63' }, 'Last 3 months'), h('option', { value: '126' }, 'Last 6 months'), h('option', { value: '252' }, 'Last 12 months'));
      look.value = st.lookMode === 'blend' ? 'blend' : String(TL.val(st, st.look));
      if (![...look.options].some(o => o.value === look.value)) { look.append(h('option', { value: look.value }, `Last ${look.value} days`)); look.value = String(TL.val(st, st.look)); }
      look.onchange = () => { if (look.value === 'blend') st.lookMode = 'blend'; else { st.lookMode = 'single'; setNum(st, 'look', +look.value); } changed(); };
      const filt = h('select', {}, h('option', { value: 'none' }, 'No extra condition'), h('option', { value: 'positive' }, 'Only if it has been rising'), h('option', { value: 'beatsSafe' }, 'Only if it beat the safe fund'), h('option', { value: 'trend' }, 'Only if above its long-term average'));
      filt.value = st.absFilter || 'none';
      filt.onchange = () => { st.absFilter = filt.value; changed(); renderControls(); };
      ed.append(h('h3', { class: 'sub' }, 'Rotation rules'),
        h('label', { class: 'fld' }, h('span', {}, 'How many funds to hold at once'), topIn),
        h('label', { class: 'fld' }, h('span', {}, 'Rank funds by how much they rose over'), look),
        h('label', { class: 'fld' }, h('span', {}, 'Extra safety condition'), filt));
    }
    if (st.mode === 'trend' || (st.mode === 'momentum' && st.absFilter === 'trend')) {
      const f = h('input', { type: 'number', min: 20, max: 400, step: 10, value: TL.val(st, st.filter), style: 'width:90px' });
      f.oninput = () => { const v = Math.round(+f.value); if (v >= 20) { setNum(st, 'filter', v); changed(); } };
      ed.append(h('label', { class: 'fld' }, h('span', {}, 'Long-term average (days)'), f));
    }
    const safe = h('select', {}, ...SAFE_CHOICES.map(([v, l]) => h('option', { value: v }, l)));
    safe.value = st.safe || 'cash';
    safe.onchange = () => { st.safe = safe.value; changed(); };
    const reb = h('select', {}, h('option', { value: 'monthly' }, 'Every month'), h('option', { value: 'quarterly' }, 'Every 3 months'), h('option', { value: 'weekly' }, 'Every week'));
    reb.value = st.rebalance || 'monthly';
    reb.onchange = () => { st.rebalance = reb.value; changed(); };
    const more = h('details', { class: 'fold' }, h('summary', {}, 'More options'));
    if (st.mode !== 'fixed') {
      more.append(h('label', { class: 'fld' }, h('span', {}, 'Money it isn\'t using goes to'), safe));
      const wt = h('select', {}, h('option', { value: 'equal' }, 'Equal amounts'), h('option', { value: 'invvol' }, 'More in calmer funds'));
      wt.value = st.weighting || 'equal';
      wt.onchange = () => { st.weighting = wt.value; changed(); };
      more.append(h('label', { class: 'fld' }, h('span', {}, 'How to split the money'), wt));
    }
    more.append(h('label', { class: 'fld' }, h('span', {}, 'Rebalance'), reb));
    if (st.mode !== 'fixed') {
      more.append(h('p', { class: 'hint' }, 'Settings the search may change (tick to allow):'));
      const dials = h('div', { class: 'dials' });
      dialsEditor(dials, relevantDials(st), { onChange: () => { A.persist(); dropExam(); debouncedRefresh(); }, editableLabels: false, allowDelete: false, rerender: renderControls });
      more.append(dials);
    }
    ed.append(more);
  }
  // Settings for the leverage bots: how much boost, the trend switch, and optional volatility steering.
  function renderLeverage(ed, st, changed) {
    const num = (key, label, step, min, max) => {
      const i = h('input', { type: 'number', step, min, max, value: TL.val(st, st[key]), style: 'width:100px' });
      i.oninput = () => { const v = parseFloat(i.value); if (Number.isFinite(v) && v >= min && v <= max) { setNum(st, key, v); changed(); } };
      return h('label', { class: 'fld' }, h('span', {}, label), i);
    };
    const steer = h('select', {}, h('option', { value: 'trend' }, 'Fixed boost while the trend is up'), h('option', { value: 'vol' }, 'Steer by volatility: more when calm, less when wild'));
    steer.value = st.steer || 'trend';
    steer.onchange = () => { st.steer = steer.value; changed(); renderControls(); };
    const market = h('select', {}, h('option', { value: 'spy' }, 'S&P 500 funds (2001 to today)'), h('option', { value: 'long' }, 'Whole US market since 1926 (research data)'));
    market.value = st.base === 'USMKT' ? 'long' : 'spy';
    market.onchange = () => {
      if (market.value === 'long') Object.assign(st, { base: 'USMKT', lev: 'USMKT2X', safe: 'USTB', assets: ['USMKT', 'USMKT2X'] });
      else Object.assign(st, { base: 'SPY', lev: 'SSO', safe: 'BIL', assets: ['SPY', 'SSO'] });
      changed(); renderControls();
    };
    ed.append(h('label', { class: 'fld' }, h('span', {}, 'Test it on'), market),
      h('p', { class: 'hint' }, market.value === 'long' ? 'Runs on the whole US stock market back to 1926, with a simulated 2x version and T-bills. Use the "Years to test" menu to pick eras like the Great Depression. It only has one price a day, so the crash trigger can only react at the close. The daily bot can\'t trade these: switch back to the S&P 500 funds for live use.' : 'Uses the real S&P 500 fund (SPY), a 2x fund (SSO) and a T-bill fund (BIL).'));
    ed.append(h('p', { class: 'warnline' }, 'Leverage multiplies gains and losses. A sudden one-day crash can hit before the trend switch reacts: on Black Monday 1987 a 2x version lost about 35% in a day.'));
    ed.append(h('label', { class: 'fld' }, h('span', {}, 'How it sizes the boost'), steer));
    if (st.steer === 'vol') {
      ed.append(num('tv', 'Aim for this yearly volatility (%)', 1, 5, 40), num('cap', 'Most boost allowed (x, up to 2)', 0.25, 1, 2), num('volDays', 'Volatility lookback (days)', 5, 5, 120));
    } else ed.append(num('boost', 'Boost: how many times the S&P 500 (1 to 2)', 0.25, 1, 2));
    ed.append(num('trendDays', 'Trend average (days)', 25, 20, 400), num('band', 'Buffer around the average (%)', 1, 0, 10));
    // Crash trigger
    const g = TL.val(st, st.guard) || 0;
    const gOn = h('input', { type: 'checkbox' }); gOn.checked = g > 0;
    gOn.onchange = () => { setNum(st, 'guard', gOn.checked ? 6 : 0); changed(); renderControls(); };
    ed.append(h('h3', { class: 'sub' }, 'Crash trigger'), h('label', { class: 'check' }, gOn, 'Sell straight away if the S&P 500 falls sharply during a day'));
    ed.append(h('p', { class: 'hint' }, 'The trend switch only checks closing prices, so a sudden crash can hit first. The trigger sells the stock positions the moment the price is a set % below the previous close. It helped hugely on Black Monday 1987 and in March 2020, but on 6 May 2010 (the "Flash Crash") it sold at the bottom of a 10% plunge that recovered within minutes. It is off by default because the evidence is mixed.'));
    if (g > 0) ed.append(num('guard', 'Trigger when it falls this much in a day (%)', 1, 1, 15), num('cool', 'Then wait this many days before boosting again', 5, 0, 60));
    ed.append(h('p', { class: 'hint' }, 'It checks every day. It holds the boost while the S&P 500 is above its average by more than the buffer, and moves to T-bills (BIL) once it falls below by more than the buffer.'));
    const more = h('details', { class: 'fold' }, h('summary', {}, 'Settings the search may change'));
    const dials = h('div', { class: 'dials' });
    dialsEditor(dials, relevantDials(st), { onChange: () => { A.persist(); dropExam(); debouncedRefresh(); }, editableLabels: false, allowDelete: false, rerender: renderControls });
    more.append(dials); ed.append(more);
  }
  // Numbers in the rotation rules live in dials, so the tuner can use them too.
  function setNum(st, key, v) {
    st.params = st.params || {};
    if (!st.params[key]) st.params[key] = { label: key, v, min: v, max: v, step: 1, tune: false };
    st.params[key].v = v;
    st[key] = { p: key };
  }
  // A view of the strategy whose params list only the dials this mode actually uses.
  function relevantDials(st) {
    const keys = st.mode === 'leverage' ? (st.steer === 'vol' ? ['tv', 'cap', 'trendDays', 'band'] : ['boost', 'trendDays', 'band'])
      : st.mode === 'trend' ? ['filter'] : ['top', ...(st.lookMode === 'single' ? ['look'] : []), ...(st.absFilter === 'trend' ? ['filter'] : [])];
    const view = Object.create(st);
    view.params = {};
    for (const k of keys) if (st.params && st.params[k]) view.params[k] = st.params[k];
    return view;
  }
  function describe(st) {
    if (st.mode === 'leverage') return st.steer === 'vol'
      ? `While the S&P 500 is above its ${TL.val(st, st.trendDays)}-day average, holds up to ${TL.val(st, st.cap)}x, aiming for ${TL.val(st, st.tv)}% yearly volatility; T-bills otherwise.`
      : `Holds ${TL.val(st, st.boost)}x the S&P 500 while it is above its ${TL.val(st, st.trendDays)}-day average; T-bills otherwise.`;
    if (st.mode === 'momentum') return `Each ${st.rebalance === 'weekly' ? 'week' : st.rebalance === 'quarterly' ? 'quarter' : 'month'}, holds the top ${TL.val(st, st.top)} of ${st.assets.join(', ')} by recent gains.`;
    const w = st.weights || {}, tot = st.assets.reduce((a, x) => a + (+w[x] || 0), 0);
    const parts = st.assets.map(x => `${tot ? Math.round((+w[x] || 0) / tot * 100) : Math.round(100 / st.assets.length)}% ${x}`);
    return (st.mode === 'trend' ? 'Trend-protected mix: ' : 'Fixed mix: ') + parts.join(', ') + '.';
  }

  /* ---------- results ---------- */
  function colorFor(st, sym) {
    if (sym === 'cash') return css('--surface-3');
    const k = st.assets.indexOf(sym);
    if (k >= 0 && k < SLOTS.length) return css(SLOTS[k]);
    if (sym === st.safe) return css('--bench');
    return css('--muted');
  }
  async function refresh() {
    stale = false;
    const st = S.pf.strat;
    try {
      if (!st.assets.length) throw new Error('Pick at least one fund, under "Change what it holds".');
      const U = await A.loadUniverse(A.pfSyms(st));
      const r = A.pfRange(U, st);
      if (!r) throw new Error('That period is too short for this portfolio. Pick more years, or funds with a longer history.');
      const opt = { ...r, capital: S.market.capital, fee: S.market.fee, slip: S.market.slip, tax: A.taxRates() };
      const res = TL.backtestPortfolio(U, st, opt);
      const bench = A.pfBenchmarks(U, res.from, res.to, opt.capital, opt.fee, opt.slip);
      current = { U, res, bench, st };
      showParts(true);
      renderResults();
    } catch (e) { current = null; showParts(false); A.failed('portfolio', $('pResults'), e); }
  }
  function showParts(on) { for (const id of ['pResults', 'pFolds']) $(id).classList.toggle('hidden', !on); }
  const debouncedRefresh = A.debounce(refresh, 300);

  function renderResults() {
    const { U, res, bench, st } = current, m = res.metrics, b = bench.spy.metrics, c6 = bench.sixty ? bench.sixty.metrics : null;
    const BN = bench.label === 'the US market' ? 'US market' : 'S&amp;P 500';
    A.setHero('portfolio', { final: m.final, hold: b.final, dd: m.maxDD, holdDD: b.maxDD, trades: m.trades, fromDay: U.cal.t[res.from], toDay: U.cal.t[res.to] });
    // Leave open what was open, so changing a setting doesn't close what you were reading.
    const open = new Set([...$('pFolds').querySelectorAll('details[open]')].map(d => d.id));
    $('pResults').innerHTML = `
      <div class="fig-key"><span class="robot"><i>${esc(A.shortName(st))}</i> <b>${fmt.money(m.final)}</b></span><span class="hold">Just the ${BN} <b>${fmt.money(b.final)}</b></span>${c6 ? `<span class="third">A 60/40 mix <b>${fmt.money(c6.final)}</b></span>` : ''}<span class="when">${fmt.date(U.cal.t[res.from])} to ${fmt.date(U.cal.t[res.to])}</span></div>
      <div class="fig"><div class="chart chart-hero" id="pChart"></div></div>
      ${lateStart(st, U, res.from)}${simNote(st)}${S.market.tax && S.market.tax.on ? '<p class="hint">All figures are after estimated tax.</p>' : ''}`;
    $('pFolds').innerHTML = `
      <details class="fold" id="pFoldHolds"><summary>What it holds, now and before</summary>
        <div class="holdings" id="pNow"></div>
        <p class="hint" id="pNowNote"></p>
        <div class="legend" id="pStripLegend"></div>
        <div class="heat-wrap"><canvas class="alloc-strip" id="pStrip" height="120"></canvas><div class="tip hidden" id="pTip"></div></div>
      </details>
      <details class="fold" id="pFoldLog"><summary>Every rebalance</summary><div class="tbl-wrap" id="pLog"></div></details>
      <details class="fold" id="pFoldMore"><summary>More numbers</summary><div class="stats">
        ${stat('Growth a year', fmt.pct(m.cagr), `${BN} ${fmt.pct(b.cagr)}${c6 ? `, 60/40 ${fmt.pct(c6.cagr)}` : ''}`)}
        ${stat('Worst drop', fmt.pctPlain(m.maxDD), `${BN} ${fmt.pctPlain(b.maxDD)}${c6 ? `, 60/40 ${fmt.pctPlain(c6.maxDD)}` : ''}`)}
        ${stat('Smoothness (Sharpe ratio)', fmt.num(m.sharpe), `${BN} ${fmt.num(b.sharpe)}${c6 ? `, 60/40 ${fmt.num(c6.sharpe)}` : ''}`)}
        ${m.taxPaid ? stat('Estimated tax paid', fmt.money(m.taxPaid), `${BN}, sold at the end: ${fmt.money(b.taxPaid)}`) : ''}
        ${stat('Orders placed', String(m.trades), `about ${(m.trades / m.years).toFixed(0)} a year`)}
        ${stat('Money traded per year', fmt.pctPlain(m.turnover, 0), 'of the starting money')}
        ${st.mode === 'leverage' && (TL.val(st, st.guard) || 0) > 0 ? stat('Crash trigger fired', String(m.guardHits), 'times it sold during a sharp fall') : ''}
      </div></details>
      <div id="pLuck"></div>`;
    for (const d of $('pFolds').querySelectorAll('details')) d.open = open.has(d.id);
    // money chart
    if (chart) chart.dispose();
    chart = lineChart($('pChart'));
    const pts = (eq) => Array.from(eq, (v, i) => ({ time: T(U.cal.t[res.from + i]), value: v }));
    chart.set([...(c6 ? [{ label: '60/40 mix', pts: pts(bench.sixty.equity), color: '--s3', dash: true }] : []), { label: 'Holding', pts: pts(bench.spy.equity), color: '--bench' }, { label: st.name, pts: pts(res.equity), color: '--ink', width: 3 }]);
    // The strip has no width while its section is closed.
    $('pFoldHolds').addEventListener('toggle', () => { if ($('pFoldHolds').open) drawStrip(); });
    if ($('pFoldHolds').open) drawStrip();
    luckPanel($('pLuck'), async () => {
      const raws = {}, bsym = U.calSym === 'USMKT' ? 'USMKT' : 'SPY';
      const need = [...new Set([U.calSym || 'SPY', bsym, ...st.assets, ...(st.safe && st.safe !== 'cash' ? [st.safe] : [])])];
      for (const sym of need) { const raw = await A.loadRaw(sym); raws[sym] = { s: raw.s, t: raw.t, o: raw.o, h: raw.h, l: raw.l, c: raw.c, v: raw.v }; }
      return { kind: 'portfolio', raws, calSym: U.calSym || 'SPY', strategy: st, bench: { type: 'portfolio', mode: 'fixed', assets: [bsym], weights: { [bsym]: 100 }, safe: 'cash', params: {} },
        opt: { from: res.from, to: res.to, capital: S.market.capital, fee: S.market.fee, slip: S.market.slip, tax: A.taxRates() } };
    });
    // current holdings
    const now = TL.decidePortfolio(U, st).weights;
    const syms = Object.keys(now).filter(x => now[x] > 0.0001).sort((a, c) => now[c] - now[a]);
    $('pNow').innerHTML = syms.map(x => `<div class="holding"><span class="sw" style="background:${colorFor(st, x)}"></span><span>${x === 'cash' ? 'Cash' : esc(x)}</span><b>${(now[x] * 100).toFixed(0)}%</b></div>`).join('');
    $('pNowNote').textContent = `Based on prices up to ${fmt.date(U.cal.t[U.cal.n - 1])}. ${st.mode === 'fixed' ? 'A fixed mix only tops these back up.' : 'This can change at the next rebalance.'} ${st.rebalance === 'daily' ? 'It checks every day and trades only when the mix needs to change.' : st.rebalance === 'weekly' ? 'It rebalances every week.' : `It rebalances at the start of each ${st.rebalance === 'quarterly' ? 'quarter' : 'month'}.`}`;
    // rebalance log
    const rows = res.rebal.slice().reverse().slice(0, 400).map(r => {
      const w = Object.entries(r.weights).filter(([, v]) => v > 0.0001).sort((a, c) => c[1] - a[1]).map(([k, v]) => `${k === 'cash' ? 'Cash' : k} ${(v * 100).toFixed(0)}%`).join(', ');
      return `<tr><td class="l">${fmt.date(U.cal.t[r.i])}</td><td class="l" style="white-space:normal">${esc(w)}</td></tr>`;
    }).join('');
    $('pLog').innerHTML = `<table class="data"><thead><tr><th class="l">Decided on</th><th class="l">Holds (from the next morning)</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  // Say plainly which parts of the history are simulated.
  function simNote(st) {
    const sims = A.pfSyms(st).map(A.metaOf).filter(m => m && m.simUntil && st.assets.concat(st.safe || []).includes(m.s));
    if (!sims.length) return '';
    return `<p class="hint">Simulated history: ${sims.map(m => `${esc(m.s)} before ${fmt.date(A.isoToDay(m.simUntil))}`).join(', ')}. That part is built from the S&amp;P 500 fund and T-bill rates, with the real fund's costs.</p>`;
  }
  // Explain a late start caused by a fund with a short history.
  function lateStart(st, U, from) {
    const r = A.pfRange(U, { assets: [] });
    if (!r || from <= r.from + 5) return '';
    const late = st.assets.map(x => ({ x, i: U.idx[x] ? U.idx[x].findIndex(j => j >= TL.WARM) : -1 })).sort((a, b) => b.i - a.i)[0];
    return `<p class="hint">Starts in ${new Date(U.cal.t[from] * 864e5).getUTCFullYear()}, once every fund has a year of history. The newest fund is ${esc(late.x)} (${esc(nameOf(late.x))}).</p>`;
  }
  const stat = (l, v, c) => `<div class="stat"><span>${l}</span><b>${v}</b> <em>${c}</em></div>`;

  // Stacked bar of holdings between rebalances.
  function drawStrip() {
    const { U, res, st } = current, cv = $('pStrip'), tip = $('pTip');
    const syms = [...new Set(res.rebal.flatMap(r => Object.keys(r.weights).filter(k => r.weights[k] > 0.0001)))];
    const order = [...st.assets.filter(x => syms.includes(x)), ...syms.filter(x => !st.assets.includes(x) && x !== 'cash'), ...(syms.includes('cash') ? ['cash'] : [])];
    $('pStripLegend').innerHTML = order.map(x => `<span class="li"><i class="sw" style="color:${colorFor(st, x)};height:10px;width:10px;border-radius:2px"></i>${x === 'cash' ? 'Cash' : esc(x)}</span>`).join('');
    const draw = () => {
      const W = cv.clientWidth || 600, H = 120, dpr = window.devicePixelRatio || 1;
      cv.width = W * dpr; cv.height = (H + 18) * dpr; cv.style.height = (H + 18) + 'px';
      const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H + 18);
      const span = res.to - res.from + 1, x = (i) => (i - res.from) / span * W;
      res.rebal.forEach((r, k) => {
        const x0 = x(r.i + 1), x1 = k + 1 < res.rebal.length ? x(res.rebal[k + 1].i + 1) : W;
        let y = 0;
        for (const sym of order) {
          const w = r.weights[sym] || 0; if (w <= 0) continue;
          g.fillStyle = colorFor(st, sym); g.fillRect(x0, y, Math.max(1, x1 - x0), w * H); y += w * H;
        }
      });
      g.fillStyle = css('--muted'); g.font = '11px "Schibsted Grotesk", system-ui, sans-serif'; g.textBaseline = 'top';
      let lastYear = null, lastX = -99;
      for (let i = res.from; i <= res.to; i++) {
        const yr = new Date(U.cal.t[i] * 864e5).getUTCFullYear();
        if (yr !== lastYear) { const px = x(i); if (px - lastX > 34) { g.fillText(String(yr), px + 2, H + 4); lastX = px; } lastYear = yr; }
      }
    };
    draw();
    cv.onmousemove = (ev) => {
      const rect = cv.getBoundingClientRect(), px = ev.clientX - rect.left, i = res.from + Math.floor(px / rect.width * (res.to - res.from + 1));
      let r = null; for (const x2 of res.rebal) if (x2.i + 1 <= i) r = x2;
      if (!r) { tip.classList.add('hidden'); return; }
      tip.innerHTML = `<b>${fmt.date(U.cal.t[Math.min(i, res.to)])}</b><br>` + Object.entries(r.weights).filter(([, v]) => v > 0.0001).sort((a, c) => c[1] - a[1]).map(([k, v]) => `${k === 'cash' ? 'Cash' : esc(k)}: ${(v * 100).toFixed(0)}%`).join('<br>');
      tip.classList.remove('hidden');
      tip.style.left = Math.min(px + 12, rect.width - tip.offsetWidth - 4) + 'px'; tip.style.top = '4px';
    };
    cv.onmouseleave = () => tip.classList.add('hidden');
    if (stripRedraw) window.removeEventListener('resize', stripRedraw);
    stripRedraw = draw; window.addEventListener('resize', draw);
    if (stripTheme) document.removeEventListener('tl-theme', stripTheme);
    stripTheme = drawStrip; document.addEventListener('tl-theme', stripTheme);
  }

  /* ---------- search + sealed exam ---------- */
  function dropExam() {
    stopTuner();
    pfResult = null; $('pExam').className = 'exam hidden'; $('pExam').innerHTML = '';
    $('pRun').textContent = 'Find better settings';
    A.setExam('portfolio', false);
  }
  function stopTuner() {
    if (!worker) return;
    worker.terminate(); worker = null;
    $('pProgress').classList.add('hidden'); $('pRun').textContent = 'Find better settings';
  }
  async function runTuner() {
    const st = S.pf.strat;
    const view = relevantDials(st);
    if (!Object.values(view.params).some(d => d.tune)) { A.toast('Tick at least one setting for the search to change, under "Change what it holds".'); return; }
    const U = await A.loadUniverse(A.pfSyms(st)), r = A.pfRange(U, st);
    if (!r || r.to - r.from < 500) { A.toast('Pick more years: it needs at least two.'); return; }
    const split = r.from + Math.floor((r.to - r.from) * S.auto.split / 100);
    const syms = A.pfSyms(st), raws = {};
    for (const x of syms) { const raw = await A.loadRaw(x); raws[x] = { s: raw.s, t: raw.t, o: raw.o, h: raw.h, l: raw.l, c: raw.c, v: raw.v }; }
    const strat = TL.clone(st); strat.params = TL.clone(view.params);
    stopTuner();
    worker = new Worker('js/tuner-worker.js');
    const prog = $('pProgress'), bar = prog.querySelector('i'), label = prog.querySelector('span');
    prog.classList.remove('hidden'); bar.style.width = '0%'; label.textContent = 'Starting…'; $('pRun').textContent = 'Stop searching';
    const goal = S.auto.goal;
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') { bar.style.width = (m.done / m.total * 100).toFixed(0) + '%'; label.textContent = `Tried ${m.done.toLocaleString()} of ${m.total.toLocaleString()} on the older years`; return; }
      stopTuner();
      if (!m.top.length) { A.toast('None of those settings could be scored. Try more years.'); return; }
      pfResult = { ...m, U, from: r.from, to: r.to, split, strat, goal, pick: m.top[0], opened: false };
      $('pRun').textContent = 'Go back to the exam';
      renderExam(); A.setExam('portfolio', true);
      if (S.tab !== 'portfolio') TLNotice.show({ title: `The search for ${A.shortName(strat)} is done.`, body: 'Its exam is still sealed.', actions: [{ label: 'See it', run: backToExam }] });
    };
    worker.onerror = (e) => { stopTuner(); A.toast({ title: 'The search stopped with an error.', body: e.message || '', actions: [{ label: 'Try again', run: () => A.attempt(runTuner) }] }); };
    worker.postMessage({ type: 'tune-portfolio', key: syms.join(','), raws, strategy: strat, budget: S.auto.budget, goal,
      capital: S.market.capital, fee: S.market.fee, slip: S.market.slip, trainFrom: r.from, trainTo: split - 1, testFrom: split, testTo: r.to });
  }
  const valuesText = (st, v) => Object.entries(v).map(([k, x]) => `${st.params[k] ? st.params[k].label : k}: ${x}`).join(' · ');
  function renderExam() {
    const R = pfResult, { U, from, to, split } = R, m = S.market, o = { capital: m.capital, fee: m.fee, slip: m.slip };
    const hold = (a, b) => A.pfBenchmarks(U, a, b, m.capital, m.fee, m.slip).spy;
    TLExam.show($('pExam'), {
      tried: R.tried, days: Array.from(U.cal.t).slice(from, to + 1), split: split - from, toNow: to === U.cal.n - 1,
      robot: TL.backtestPortfolio(U, TL.withValues(R.strat, R.pick.values), { ...o, from, to }).equity, hold: hold(from, to).equity,
      train: R.pick.train, trainHold: hold(from, split - 1).metrics, test: R.pick.test, testHold: hold(split, to).metrics,
      original: TL.backtestPortfolio(U, R.strat, { ...o, from: split, to }).metrics,
      settings: valuesText(R.strat, R.pick.values), opened: R.opened,
      onOpen: () => { R.opened = true; }, onSeal: () => { R.opened = false; },
      onClose: () => A.setExam('portfolio', false), onKeep: keepOriginal, onUse: useNew, more: examMore,
    });
  }
  const backToExam = () => { A.showTab('portfolio'); renderExam(); A.setExam('portfolio', true); };
  function withNew(values) {
    const st = TL.clone(S.pf.strat);
    for (const [k, v] of Object.entries(values)) if (st.params[k]) st.params[k].v = v;
    return st;
  }
  function keepOriginal() {
    const st = withNew(pfResult.pick.values);
    delete st.builtin; st.id = A.newId('p'); st.name = `${A.shortName(st)}, new settings`;
    const off = () => { S.portfolios = S.portfolios.filter(p => p.id !== st.id); changed(); }, changed = () => { A.persist(); fillSelect(); };
    S.portfolios.push(st); changed(); A.setExam('portfolio', false);
    TLNotice.show({ title: 'Kept the original settings.', body: `The new ones are in My robots as "${st.name}".`, brief: true, actions: [{ label: 'Undo', run: () => { off(); backToExam(); } }] });
  }
  function useNew() {
    const before = S.pf.strat, put = (st) => { S.pf.strat = st; A.persist(); renderControls(); refresh(); };
    put(withNew(pfResult.pick.values)); A.setExam('portfolio', false);
    TLNotice.show({ title: `${A.shortName(before)} now uses the new settings.`, body: valuesText(pfResult.strat, pfResult.pick.values), brief: true, actions: [{ label: 'Undo', run: () => { put(before); backToExam(); } }] });
  }
  function examMore(el) {
    const R = pfResult, G = TL.GOALS[R.goal];
    el.innerHTML = `<details class="fold"><summary>The ${R.top.length} best, and how each did in the exam</summary>
      <p class="hint">Scored on ${esc(G.short)}. If most of them do well in the exam, that is a better sign than one lucky winner. Pick a row to see its exam.</p>
      <div class="tbl-wrap"><table class="data"><thead><tr><th>#</th><th class="l">Settings</th><th>Studied</th><th>Exam</th><th>Exam growth a year</th></tr></thead><tbody>
      ${R.top.map((r, k) => `<tr class="pick${r === R.pick ? ' sel' : ''}"><td><button class="linky" aria-label="Show number ${k + 1}">${k + 1}</button></td><td class="l">${esc(valuesText(R.strat, r.values))}</td><td>${G.fmt(r.score)}</td><td>${G.fmt(r.testScore)}</td><td>${fmt.pct(r.test.cagr)}</td></tr>`).join('')}
      </tbody></table></div></details>
      <div class="btns"><button class="btn" data-do="again">Search again</button></div>`;
    el.querySelectorAll('tr.pick').forEach((tr, k) => { tr.onclick = () => { R.pick = R.top[k]; renderExam(); $('pExam').scrollIntoView({ block: 'start' }); }; });
    el.querySelector('[data-do=again]').onclick = () => { dropExam(); A.attempt(runTuner); };
  }

  /* ---------- boot ---------- */
  function boot() {
    if (!S.pf.strat || !getPf(S.pf.stratId)) S.pf.strat = TL.clone(getPf(S.pf.stratId) || TL.PORTFOLIOS[0]);
    fillSelect(); renderControls();
    $('pStrat').onchange = () => useStrategy(getPf($('pStrat').value), $('pStrat').value);
    $('pRun').onclick = () => { if (worker) stopTuner(); else if (pfResult) backToExam(); else A.attempt(runTuner); };
    $('pSaveAlgo').onclick = () => {
      const st = TL.clone(S.pf.strat), existing = S.portfolios.findIndex(p => p.id === S.pf.stratId);
      delete st.builtin;
      if (existing >= 0) { const before = S.portfolios[existing]; S.portfolios[existing] = st; TLNotice.show({ title: `Saved your changes to "${st.name}".`, brief: true, actions: [{ label: 'Undo', run: () => { S.portfolios = S.portfolios.map(p => p.id === before.id ? before : p); useStrategy(before, before.id); } }] }); }
      else {
        st.id = A.newId('p');
        if (TL.PORTFOLIOS.some(p => p.name === st.name)) st.name += ', my version';
        S.portfolios.push(st); S.pf.stratId = st.id; S.pf.strat = TL.clone(st);
        TLNotice.show({ title: `"${st.name}" is in My robots.`, brief: true, actions: [{ label: 'See it', run: () => A.showTab('saved') }] });
      }
      A.persist(); fillSelect(); renderControls(); document.dispatchEvent(new CustomEvent('tl-strategies'));
    };
    $('pSaveSetup').onclick = () => { if (current) A.savePortfolioSetup(S.pf.strat, current.U, current.res, current.bench); };
    $('pLock').onclick = () => A.attempt(() => A.lockForwardPortfolio(S.pf.strat));
    document.addEventListener('tl-open-portfolio', (e) => useStrategy(e.detail, e.detail.id));
    document.addEventListener('tl-show-portfolio', () => { if (stale || !current) refresh(); });
    document.addEventListener('tl-market', () => { stale = true; dropExam(); if (S.tab === 'portfolio') refresh(); });
  }
  // A saved portfolio was deleted or brought back somewhere else.
  document.addEventListener('tl-strategies', () => { if (!A.ready || !S.pf.strat) return; if (!getPf(S.pf.stratId)) useStrategy(TL.PORTFOLIOS.find(p => p.id === 'pf-balanced')); else fillSelect(); });
  if (A.ready) boot(); else document.addEventListener('tl-ready', boot, { once: true });
})();
