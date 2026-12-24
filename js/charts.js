/* Charts: the results panel (money chart, price chart, replay, trade list)
 * and the search's heatmap. Uses lightweight-charts for the time-series charts. */
(function () {
  'use strict';
  const LWC = window.LightweightCharts;
  const FALLBACK = { '--surface': '#ffffff', '--muted': '#5e5e69', '--grid': '#ececf0', '--axis': '#dcdce2', '--ink': '#14141a', '--ink-2': '#3a3a44', '--bench': '#8a8a96', '--good': '#14141a', '--bad': '#8a8a96', '--surface-3': '#ececf0' };
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || FALLBACK[n] || '#14141a';
  const SLOTS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8'];
  const registry = new Set();

  /* ---------- formatting ---------- */
  const fmt = {
    money(x) { if (!Number.isFinite(x)) return '–'; const a = Math.abs(x); return (x < 0 ? '−$' : '$') + (a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1000 ? Math.round(a).toLocaleString('en-US') : a.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })); },
    price(x) { return Number.isFinite(x) ? '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '–'; },
    pct(x, d = 1) { return Number.isFinite(x) ? (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(d) + '%' : '–'; },
    pctPlain(x, d = 1) { return Number.isFinite(x) ? Math.abs(x).toFixed(d) + '%' : '–'; },
    num(x, d = 2) { return Number.isFinite(x) ? x.toFixed(d) : '–'; },
    date(day) { return new Date(day * 86400000).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }); },
    year(day) { return new Date(day * 86400000).getUTCFullYear(); },
    signClass(x) { return x > 0 ? 'up' : x < 0 ? 'down' : ''; },
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- chart base ---------- */
  const FONT = '"Schibsted Grotesk", system-ui, sans-serif';
  function baseOptions() {
    return {
      autoSize: true,
      layout: { background: { type: 'solid', color: css('--surface') }, textColor: css('--muted'), fontFamily: FONT, fontSize: 12 },
      grid: { vertLines: { visible: false }, horzLines: { color: css('--grid') } },
      rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: 0.08, bottom: 0.06 } },
      timeScale: { borderColor: css('--axis'), rightOffset: 2, minBarSpacing: 0.05 },
      crosshair: { mode: 0, vertLine: { color: css('--axis'), labelBackgroundColor: css('--ink') }, horzLine: { color: css('--axis'), labelBackgroundColor: css('--ink') } },
      localization: { priceFormatter: (p) => p >= 1000 ? Math.round(p).toLocaleString('en-US') : p.toFixed(2) },
    };
  }
  function makeChart(el, onTheme) {
    const chart = LWC.createChart(el, baseOptions());
    const entry = { chart, onTheme };
    registry.add(entry);
    return { chart, dispose() { registry.delete(entry); chart.remove(); } };
  }
  function restyleAll() {
    for (const e of registry) { e.chart.applyOptions(baseOptions()); if (e.onTheme) e.onTheme(); }
    document.dispatchEvent(new CustomEvent('tl-theme'));
  }
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', restyleAll);

  const T = (day) => day * 86400;

  // Keep two charts scrolled and zoomed together.
  function syncCharts(a, b) {
    let busy = false;
    const link = (x, y) => x.timeScale().subscribeVisibleLogicalRangeChange(r => {
      if (busy || !r) return; busy = true; y.timeScale().setVisibleLogicalRange(r); busy = false;
    });
    link(a, b); link(b, a);
  }

  /* ---------- results panel ---------- */
  const SPEEDS = [[5, 'Slow'], [20, 'Normal'], [60, 'Fast'], [250, 'Very fast']];
  const monthYear = (day) => new Date(day * 86400000).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  // Pins a short note to one day on a chart, just under the line it talks about.
  function pinNote(chart, box, el) {
    let at = null;
    const place = () => {
      if (!at) { el.hidden = true; return; }
      const x = chart.timeScale().timeToCoordinate(at.time), y = at.series.priceToCoordinate(at.value);
      el.hidden = x == null || y == null;
      if (el.hidden) return;
      const w = el.offsetWidth, room = chart.timeScale().width();
      el.style.left = Math.max(0, x + 14 + w > room ? x - 14 - w : x + 14) + 'px';
      el.style.top = Math.min(Math.max(0, y - 6), box.clientHeight - el.offsetHeight - 30) + 'px';
    };
    const later = () => requestAnimationFrame(place);
    chart.timeScale().subscribeVisibleLogicalRangeChange(later);
    new ResizeObserver(later).observe(box);
    return (next) => { at = next; later(); };
  }

  // The deepest fall of a money curve: how far, and the day it bottomed.
  function deepest(curve) {
    let peak = curve[0], dd = 0, k = 0;
    for (let i = 0; i < curve.length; i++) { if (curve[i] > peak) peak = curve[i]; const d = 1 - curve[i] / peak; if (d > dd) { dd = d; k = i; } }
    return { k, dd: dd * 100 };
  }
  function fallAt(curve, k) { let peak = curve[0]; for (let i = 1; i <= k; i++) if (curve[i] > peak) peak = curve[i]; return (1 - curve[k] / peak) * 100; }

  /* What the result means, in words. Money first, then what the ride was like. */
  function meaning({ final, hold, dd, holdDD, trades }) {
    if (trades === 0) return 'Its rules never said buy in these years, so the money just sat there. <b>Try more years, or looser rules.</b>';
    const diff = final - hold, close = Math.abs(diff) < hold * 0.01, more = diff > 0;
    const lead = close ? 'That is about the same as buying once and doing nothing.' : `That is ${fmt.money(Math.abs(diff))} ${more ? 'more' : 'less'} than buying once and doing nothing.`;
    const a = fmt.pctPlain(dd, 0), b = fmt.pctPlain(holdDD, 0), safer = dd < holdDD - 3, rougher = dd > holdDD + 3;
    if (safer) return `${lead} ${more || close ? `Your worst crash was smaller too: ${a}, not ${b}. <b>Now see if it lasts on years it hasn't studied.</b>` : `What you bought with it: your worst crash was ${a}, not ${b}. <b>Think of it as insurance.</b>`}`;
    if (rougher) return `${lead} ${more ? `You paid for it in nerves: your worst crash was ${a}, not ${b}. <b>Bigger gains, bigger falls.</b>` : `And your worst crash was bigger: ${a}, not ${b}. <b>Doing nothing won on both counts.</b>`}`;
    return `${lead} Your worst crash was about the same, ${a} against ${b}. ${more ? '<b>Now see if it lasts on years it hasn\'t studied.</b>' : '<b>Doing nothing was simpler.</b>'}`;
  }

  class Results {
    // onResult gets the numbers for the big sentence at the top of the page.
    constructor(root, onResult) {
      this.root = root; this.onResult = onResult;
      root.innerHTML = `
        <div class="results">
          <div class="fig-key"><span class="robot"><i class="r-name"></i> <b class="r-eq"></b></span><span class="hold">Just holding <b class="r-bh"></b></span><span class="when r-when"></span></div>
          <div class="fig"><div class="chart chart-hero r-mchart"></div><p class="fig-note" hidden></p></div>
          <p class="hint r-notes"></p>
          <details class="fold r-fold"><summary class="r-tsum">Every trade</summary>
            <div class="replay">
              <button class="btn primary r-play">Replay it day by day</button>
              <label class="check">Speed <select class="r-speed">${SPEEDS.map(([v, l]) => `<option value="${v}"${v === 20 ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
              <input type="range" class="r-scrub" min="0" max="1" value="1" aria-label="Replay position">
              <button class="btn r-exit hidden">Show everything</button>
              <span class="rp-read r-read"></span>
            </div>
            <div class="legend r-plegend"></div>
            <div class="chart chart-lg r-pchart"></div>
            <div class="chart-tools">
              <label class="check"><input type="checkbox" class="r-log" checked> Log scale</label>
              <label class="check"><input type="checkbox" class="r-candles"> Candles</label>
              <span class="hint">Log scale draws a 10% move the same size in 2003 and in 2025.</span>
            </div>
            <div class="r-trades"></div>
          </details>
          <details class="fold"><summary>More numbers</summary><div class="stats r-more"></div></details>
          <div class="r-luck"></div>
        </div>`;
      const q = (c) => root.querySelector(c);
      this.el = { name: q('.r-name'), eq: q('.r-eq'), bh: q('.r-bh'), when: q('.r-when'), note: q('.fig-note'), notes: q('.r-notes'), fold: q('.r-fold'), more: q('.r-more'), play: q('.r-play'), speed: q('.r-speed'), scrub: q('.r-scrub'), read: q('.r-read'), exit: q('.r-exit'), log: q('.r-log'), candles: q('.r-candles'), plegend: q('.r-plegend'), pchart: q('.r-pchart'), mchart: q('.r-mchart'), tsum: q('.r-tsum'), trades: q('.r-trades') };
      this.replay = { on: false, playing: false, k: 0, raf: 0 };
      luckPanel(root.querySelector('.r-luck'), async () => {
        const c = this.ctx; if (!c) return null;
        const raw = await TLApp.loadRaw(c.series.sym);
        return { kind: 'stock', raw: { s: raw.s, t: raw.t, o: raw.o, h: raw.h, l: raw.l, c: raw.c, v: raw.v }, strategy: c.strat, opt: { from: c.from, to: c.to, capital: c.capital, fee: c.fee, slip: c.slip, tax: c.tax } };
      });
      this.el.play.onclick = () => this.togglePlay();
      this.el.exit.onclick = () => this.exitReplay();
      this.el.scrub.oninput = () => { this.pause(); this.enterReplay(+this.el.scrub.value); };
      this.el.log.onchange = () => this.applyScale();
      this.el.candles.onchange = () => { if (this.data) { this.buildSeries(); this.fillAll(); } };
      // The price chart has no size while its section is closed.
      this.el.fold.addEventListener('toggle', () => { if (this.el.fold.open && this.pc && !this.replay.on) requestAnimationFrame(() => { this.setMarkers(this.data.markers.length, true); this.pc.chart.timeScale().fitContent(); }); });
    }

    ensureCharts() {
      if (this.pc) return;
      this.pc = makeChart(this.el.pchart, () => this.recolor());
      this.mc = makeChart(this.el.mchart, () => this.recolor());
      syncCharts(this.pc.chart, this.mc.chart);
      this.pc.chart.subscribeCrosshairMove(p => this.onCross(p));
      this.mc.chart.subscribeCrosshairMove(p => this.onCross(p));
      this.pin = pinNote(this.mc.chart, this.el.mchart, this.el.note);
    }

    render(ctx) {
      this.exitReplay(true);
      this.ctx = ctx;
      const { series: s, strat } = ctx;
      const opt = { from: ctx.from, to: ctx.to, capital: ctx.capital, fee: ctx.fee, slip: ctx.slip, tax: ctx.tax };
      const res = TL.backtest(s, strat, opt);
      const bh = TL.buyHoldCurve(s, res.from, res.to, ctx.capital);
      const bhStats = TL.curveStats(bh, res.metrics.years, ctx.capital);
      this.res = res; this.bh = bh; this.bhStats = bhStats;
      this.el.name.textContent = ctx.title || strat.name;
      this.renderNumbers();
      this.prepareData();
      this.ensureCharts();
      this.buildSeries();
      this.fillAll();
      this.renderTrades();
      return res;
    }

    renderNumbers() {
      const m = this.res.metrics, b = this.bhStats, cap = this.ctx.capital, s = this.ctx.series;
      this.holdFinal = TL.afterTaxHold(cap * (1 + b.totalReturn / 100), cap, m.years, this.ctx.tax);
      const bhCagr = (Math.pow(this.holdFinal / cap, 1 / m.years) - 1) * 100;
      const meta = window.TLApp && TLApp.metaOf(s.sym), notes = [];
      if (this.ctx.tax) notes.push(`These totals are after estimated tax. The robot paid ${fmt.money(m.taxPaid)}; holding is taxed once at the end.`);
      if (meta && meta.closeOnly) notes.push("This long-history series has one price a day, so trades happen at the next day's close.");
      this.el.notes.textContent = notes.join(' ');
      if (this.onResult) this.onResult({ final: m.final, hold: this.holdFinal, dd: m.maxDD, holdDD: b.maxDD, trades: m.trades, fromDay: s.t[this.res.from], toDay: s.t[this.res.to] });
      const stat = ([l, v, c]) => `<div class="stat"><span>${l}</span><b>${v}</b> <em>${c}</em></div>`;
      this.el.more.innerHTML = [
        ['Growth a year', fmt.pct(m.cagr), `holding ${fmt.pct(bhCagr)}`],
        ['Worst drop', fmt.pctPlain(m.maxDD), `holding ${fmt.pctPlain(b.maxDD)}`],
        ['Smoothness (Sharpe ratio)', fmt.num(m.sharpe), `holding ${fmt.num(b.sharpe)}. Higher is smoother.`],
        ['Trades that made money', m.trades ? fmt.pctPlain(m.winRate, 0) : '–', m.trades ? `of ${m.trades}` : 'no trades'],
        ['Time in the market', fmt.pctPlain(m.exposure, 0), 'of all days'],
        ['Average trade', fmt.pct(m.avgTrade), 'after fees'],
      ].map(stat).join('');
      this.restKey();
    }
    // The key above the chart shows the final figures until you point at a day.
    restKey() {
      const s = this.ctx.series;
      this.el.eq.textContent = fmt.money(this.res.metrics.final);
      this.el.bh.textContent = fmt.money(this.holdFinal);
      this.el.when.textContent = `${fmt.date(s.t[this.res.from])} to ${fmt.date(s.t[this.res.to])}`;
    }
    keyAt(i) {
      const s = this.ctx.series;
      this.el.eq.textContent = fmt.money(this.data.eq[i].value);
      this.el.bh.textContent = fmt.money(this.data.bh[i].value);
      this.el.when.textContent = fmt.date(s.t[this.res.from + i]);
    }

    prepareData() {
      const { series: s, strat } = this.ctx, res = this.res, from = res.from, to = res.to;
      const n = to - from + 1, times = new Array(n);
      for (let i = 0; i < n; i++) times[i] = T(s.t[from + i]);
      const line = [], candles = [], eq = [], bh = [];
      for (let i = 0; i < n; i++) {
        const j = from + i;
        line.push({ time: times[i], value: s.close[j] });
        candles.push({ time: times[i], open: s.open[j], high: s.high[j], low: s.low[j], close: s.close[j] });
        eq.push({ time: times[i], value: res.equity[i] });
        bh.push({ time: times[i], value: this.bh[i] });
      }
      // Lines for any price-scale indicator used in the rules
      const seen = new Map();
      for (const g of [strat.buy, strat.sell]) for (const r of g.rules || []) for (const o of [r.a, r.b]) {
        const d = TL.IND[o.k];
        if (!d || d.scale !== 'price' || !d.args.length) continue;
        const args = o.args.map(x => TL.val(strat, x)), key = o.k + args.join(',');
        if (seen.has(key) || seen.size >= 4) continue;
        const arr = TL.indicator(s, o.k, args), pts = [];
        for (let i = 0; i < n; i++) { const v = arr[from + i]; pts.push(Number.isFinite(v) ? { time: times[i], value: v } : { time: times[i] }); }
        seen.set(key, { label: TL.describeOperand(strat, o), pts });
      }
      const markers = [];
      for (const t of res.trades) {
        markers.push({ time: T(s.t[t.entryIdx]), position: 'belowBar', shape: 'arrowUp', kind: 'buy', text: 'Buy' });
        if (!t.open) markers.push({ time: T(s.t[t.exitIdx]), position: 'aboveBar', shape: 'arrowDown', kind: 'sell', text: 'Sell' });
      }
      markers.sort((a, b) => a.time - b.time);
      this.data = { times, line, candles, eq, bh, overlays: [...seen.values()], markers, n };
    }

    buildSeries() {
      const pch = this.pc.chart, mch = this.mc.chart;
      for (const x of this.pSeries || []) pch.removeSeries(x);
      for (const x of this.mSeries || []) mch.removeSeries(x);
      const d = this.data, common = { priceLineVisible: false, lastValueVisible: false };
      this.useCandles = this.el.candles.checked;
      this.priceS = this.useCandles
        ? pch.addCandlestickSeries({ ...common, upColor: css('--bench'), downColor: css('--ink-2'), borderVisible: false, wickUpColor: css('--bench'), wickDownColor: css('--ink-2') })
        : pch.addLineSeries({ ...common, color: css('--ink-2'), lineWidth: 1.5 });
      this.overS = d.overlays.map((o, k) => pch.addLineSeries({ ...common, color: css(SLOTS[k + 1]), lineWidth: 2, crosshairMarkerVisible: false }));
      this.bhS = mch.addLineSeries({ ...common, color: css('--bench'), lineWidth: 2 });
      this.eqS = mch.addLineSeries({ ...common, color: css('--ink'), lineWidth: 3 });
      this.pSeries = [this.priceS, ...this.overS];
      this.mSeries = [this.bhS, this.eqS];
      this.applyScale();
      this.renderLegend();
    }

    recolor() {
      if (!this.priceS) return;
      if (this.useCandles) this.priceS.applyOptions({ upColor: css('--bench'), downColor: css('--ink-2'), wickUpColor: css('--bench'), wickDownColor: css('--ink-2') });
      else this.priceS.applyOptions({ color: css('--ink-2') });
      this.overS.forEach((x, k) => x.applyOptions({ color: css(SLOTS[k + 1]) }));
      this.eqS.applyOptions({ color: css('--ink') });
      this.bhS.applyOptions({ color: css('--bench') });
      this.renderLegend();
      this.setMarkers(this.lastMarkerCount == null ? this.data.markers.length : this.lastMarkerCount, true);
    }

    applyScale() {
      if (!this.pc) return;
      const mode = this.el.log.checked ? 1 : 0;
      this.pc.chart.priceScale('right').applyOptions({ mode });
      this.mc.chart.priceScale('right').applyOptions({ mode });
    }

    // Only write "Buy" or "Sell" next to an arrow when it has room to itself, so the words never pile up.
    markerObjs(count) {
      const good = css('--good'), bad = css('--bad'), d = this.data;
      const perPx = d.n / Math.max(1, this.el.pchart.clientWidth - 60), last = { buy: -Infinity, sell: -Infinity };
      const at = new Map(d.times.map((t, i) => [t, i]));
      return d.markers.slice(0, count).map((m, k) => {
        const i = at.get(m.time), next = d.markers.slice(k + 1).find(x => x.kind === m.kind);
        const room = 44 * perPx, clear = i - last[m.kind] > room && (!next || at.get(next.time) - i > room);
        last[m.kind] = i;
        return { time: m.time, position: m.position, shape: m.shape, text: clear ? m.text : '', color: m.kind === 'buy' ? good : bad };
      });
    }
    setMarkers(count, force) {
      if (!force && count === this.lastMarkerCount) return;
      this.lastMarkerCount = count;
      this.priceS.setMarkers(this.markerObjs(count));
    }

    fillAll() {
      this.fillTo(this.data.n - 1);
      this.pc.chart.timeScale().fitContent(); this.mc.chart.timeScale().fitContent();
      // Point at the worst moment for holding: it is what the robot is for.
      const w = deepest(this.bh), s = this.ctx.series, mine = fallAt(this.res.equity, w.k);
      if (w.dd < 15) { this.pin(null); return; }
      this.el.note.innerHTML = `${monthYear(s.t[this.res.from + w.k])}<br>Holding is down ${fmt.pctPlain(w.dd, 0)}.<br><b>The robot is down ${fmt.pctPlain(mine, 0)}.</b>`;
      this.pin({ time: this.data.times[w.k], value: Math.min(this.bh[w.k], this.res.equity[w.k]), series: this.bhS });
    }

    fillTo(k) {
      const d = this.data, sl = (a) => a.slice(0, k + 1);
      this.priceS.setData(sl(this.useCandles ? d.candles : d.line));
      this.overS.forEach((x, j) => x.setData(sl(d.overlays[j].pts)));
      this.eqS.setData(sl(d.eq)); this.bhS.setData(sl(d.bh));
      const t = d.times[k];
      let c = 0; while (c < d.markers.length && d.markers[c].time <= t) c++;
      this.setMarkers(c, true);
    }

    pushBar(k) {
      const d = this.data;
      this.priceS.update(this.useCandles ? d.candles[k] : d.line[k]);
      this.overS.forEach((x, j) => x.update(d.overlays[j].pts[k]));
      this.eqS.update(d.eq[k]); this.bhS.update(d.bh[k]);
      let c = this.lastMarkerCount || 0;
      while (c < d.markers.length && d.markers[c].time <= d.times[k]) c++;
      this.setMarkers(c);
    }

    renderLegend() {
      const d = this.data;
      const sw = (color) => `<i class="sw" style="color:${color}"></i>`;
      let p = `<span class="li">${sw(css('--ink-2'))}${esc(this.ctx.series.sym)} price</span>`;
      d.overlays.forEach((o, k) => { p += `<span class="li">${sw(css(SLOTS[k + 1]))}${esc(o.label)}</span>`; });
      p += `<span class="li"><i class="sw mk buy"></i>Buy</span><span class="li"><i class="sw mk sell"></i>Sell</span><span class="readout r-pread"></span>`;
      this.el.plegend.innerHTML = p;
    }

    onCross(p) {
      const pr = this.root.querySelector('.r-pread');
      if (!pr || !this.data) return;
      const i = p && p.time != null ? this.data.times.indexOf(p.time) : -1;
      if (i < 0) { pr.textContent = ''; if (this.replay.on) this.keyAt(this.replay.k); else this.restKey(); return; }
      const s = this.ctx.series, j = this.res.from + i;
      pr.textContent = `${fmt.date(s.t[j])} · ${fmt.price(s.close[j])}` + this.data.overlays.map(o => o.pts[i].value != null ? ` · ${fmt.price(o.pts[i].value)}` : '').join('');
      this.keyAt(i);
    }

    renderTrades() {
      const { series: s } = this.ctx, tr = this.res.trades;
      this.el.tsum.textContent = tr.length === 1 ? 'Its one trade' : tr.length ? `All ${tr.length} trades` : 'No trades';
      if (!tr.length) { this.el.trades.innerHTML = '<p class="hint">The rules never triggered a buy in this period.</p>'; return; }
      this.el.trades.innerHTML = `<div class="tbl-wrap"><table class="data"><thead><tr><th>#</th><th class="l">Bought</th><th>Price</th><th class="l">Sold</th><th>Price</th><th class="l">Why it sold</th><th>Days</th><th>Result</th></tr></thead><tbody>${
        tr.map((t, k) => `<tr><td>${k + 1}</td><td class="l">${fmt.date(s.t[t.entryIdx])}</td><td>${fmt.price(t.entryPrice)}</td><td class="l">${t.open ? '<span class="muted">still holding</span>' : fmt.date(s.t[t.exitIdx])}</td><td>${fmt.price(t.exitPrice)}</td><td class="l">${t.open ? '–' : esc(t.why)}</td><td>${t.exitIdx - t.entryIdx}</td><td class="${fmt.signClass(t.ret)}">${fmt.pct(t.ret)}</td></tr>`).join('')
      }</tbody></table></div>`;
    }

    /* replay */
    togglePlay() { if (this.replay.playing) this.pause(); else this.play(); }
    enterReplay(k) {
      const r = this.replay, d = this.data;
      if (!d) return;
      r.on = true;
      r.k = Math.max(0, Math.min(d.n - 1, k));
      this.pin(null);
      this.el.exit.classList.remove('hidden');
      this.el.scrub.max = d.n - 1; this.el.scrub.value = r.k;
      this.fillTo(r.k);
      this.frame(r.k);
      this.updateRead(r.k);
    }
    play() {
      const r = this.replay, d = this.data;
      if (!d) return;
      if (!r.on || r.k >= d.n - 1) this.enterReplay(Math.min(d.n - 1, 20));
      r.playing = true; r.acc = 0; r.last = performance.now();
      this.el.play.textContent = 'Pause';
      const tick = (now) => {
        if (!r.playing) return;
        const speed = +this.el.speed.value;
        r.acc += (now - r.last) / 1000 * speed; r.last = now;
        let steps = Math.floor(r.acc);
        if (steps > 0) {
          r.acc -= steps;
          while (steps-- > 0 && r.k < d.n - 1) { r.k++; this.pushBar(r.k); }
          this.frame(r.k); this.updateRead(r.k); this.el.scrub.value = r.k;
        }
        if (r.k >= d.n - 1) { this.pause(); return; }
        r.raf = requestAnimationFrame(tick);
      };
      r.raf = requestAnimationFrame(tick);
    }
    pause() { const r = this.replay; r.playing = false; cancelAnimationFrame(r.raf); this.el.play.textContent = r.on && r.k < (this.data ? this.data.n - 1 : 0) ? 'Carry on' : 'Replay it day by day'; }
    exitReplay(silent) {
      const r = this.replay;
      this.pause();
      if (!r.on) return;
      r.on = false;
      this.el.exit.classList.add('hidden');
      this.el.play.textContent = 'Replay it day by day';
      this.el.read.textContent = '';
      if (!silent && this.data) { this.fillAll(); this.restKey(); }
    }
    frame(k) {
      const win = 260;
      this.pc.chart.timeScale().setVisibleLogicalRange({ from: Math.max(-2, k - win), to: k + 4 });
    }
    updateRead(k) {
      const s = this.ctx.series, j = this.res.from + k;
      const holding = this.res.trades.find(t => t.entryIdx <= j && (t.open || t.exitIdx > j));
      this.el.read.innerHTML = `${fmt.date(s.t[j])}: robot ${fmt.money(this.data.eq[k].value)} <span class="muted">holding ${fmt.money(this.data.bh[k].value)}. It is ${holding ? 'invested' : 'in cash'}.</span>`;
      this.keyAt(k);
    }
  }

  /* ---------- "how much was luck?" panel ----------
   * makeJob() returns the worker message (without n and block); the panel runs it and draws the answer. */
  function luckPanel(el, makeJob) {
    el.innerHTML = `<details class="fold luck"><summary>How much was luck? (stress test)</summary>
      <p class="hint">This builds hundreds of alternative histories from the same years: every real day is kept, but year-long chunks are shuffled into a new order. The robot and just holding both run through each one. If the robot only wins in the order things really happened, its win may have been luck. Trend-following robots look a little worse here than in real markets, because shuffling breaks up some long trends.</p>
      <div class="btns"><button class="btn primary l-run">Run 300 alternative histories</button><span class="muted l-prog"></span></div>
      <div class="l-out"></div></details>`;
    const btn = el.querySelector('.l-run'), prog = el.querySelector('.l-prog'), out = el.querySelector('.l-out');
    btn.onclick = async () => {
      let job;
      try { job = await makeJob(); } catch (e) { prog.textContent = e.message; return; }
      if (!job) return;
      btn.disabled = true; prog.textContent = 'Starting…'; out.innerHTML = '';
      const w = new Worker('js/tuner-worker.js');
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') { prog.textContent = `${m.done} of ${m.total}`; return; }
        w.terminate(); btn.disabled = false; prog.textContent = '';
        drawLuck(out, m.out);
      };
      w.onerror = (e) => { w.terminate(); btn.disabled = false; prog.textContent = 'Something went wrong: ' + (e.message || ''); };
      w.postMessage({ type: 'luck', n: 300, block: 252, ...job });
    };
  }
  function drawLuck(el, rows) {
    const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
    const f = rows.map(r => r.final), h = rows.map(r => r.bhFinal);
    const beat = rows.filter(r => r.final > r.bhFinal).length / rows.length * 100, safer = rows.filter(r => r.dd < r.bhDD).length / rows.length * 100;
    el.innerHTML = `<p class="summary-line">In ${rows.length} alternative histories, the robot ended with <b>more money than just holding in ${beat.toFixed(0)}%</b> of them, and had <b>a smaller worst drop in ${safer.toFixed(0)}%</b>.</p>
      <div class="tiles">
        <div class="tile"><div class="lab">Typical result</div><div class="val">${fmt.money(q(f, 0.5))}</div><div class="cmp">Just holding: ${fmt.money(q(h, 0.5))}</div></div>
        <div class="tile"><div class="lab">Bad case (1 in 10)</div><div class="val">${fmt.money(q(f, 0.1))}</div><div class="cmp">Just holding: ${fmt.money(q(h, 0.1))}</div></div>
        <div class="tile"><div class="lab">Good case (1 in 10)</div><div class="val">${fmt.money(q(f, 0.9))}</div><div class="cmp">Just holding: ${fmt.money(q(h, 0.9))}</div></div>
        <div class="tile"><div class="lab">Typical worst drop</div><div class="val">${fmt.pctPlain(q(rows.map(r => r.dd), 0.5), 0)}</div><div class="cmp">Just holding: ${fmt.pctPlain(q(rows.map(r => r.bhDD), 0.5), 0)}</div></div>
      </div>
      <div class="legend"><span class="li"><i class="sw" style="color:${css('--s1')};height:10px;width:10px;border-radius:50%"></i>Robot</span><span class="li"><i class="sw" style="color:${css('--bench')};height:10px;width:10px;border-radius:50%"></i>Just holding</span><span class="li muted">Each dot is one alternative history · money at the end, log scale</span></div>
      <canvas class="luck-dots"></canvas>`;
    const cv = el.querySelector('canvas'), W = cv.parentElement.clientWidth || 600, H = 110, dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = '100%'; cv.style.height = H + 'px';
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const all = [...f, ...h].filter(x => x > 0), lo = Math.log(Math.min(...all)), hi = Math.log(Math.max(...all)), X = (v) => 12 + (Math.log(Math.max(v, 1)) - lo) / (hi - lo || 1) * (W - 24);
    const rowY = { r: 28, h: 64 }, rnd = TL_rand(3);
    g.globalAlpha = 0.55;
    for (const v of f) { g.fillStyle = css('--s1'); g.beginPath(); g.arc(X(v), rowY.r + (rnd() - 0.5) * 16, 3, 0, 7); g.fill(); }
    for (const v of h) { g.fillStyle = css('--bench'); g.beginPath(); g.arc(X(v), rowY.h + (rnd() - 0.5) * 16, 3, 0, 7); g.fill(); }
    g.globalAlpha = 1; g.strokeStyle = css('--ink'); g.lineWidth = 2;
    for (const [v, y] of [[q(f, 0.5), rowY.r], [q(h, 0.5), rowY.h]]) { g.beginPath(); g.moveTo(X(v), y - 12); g.lineTo(X(v), y + 12); g.stroke(); }
    g.fillStyle = css('--muted'); g.font = '11px ' + FONT; g.textBaseline = 'top';
    for (const v of [q(all, 0.02), q(all, 0.5), q(all, 0.98)]) g.fillText(fmt.money(v), Math.min(W - 60, Math.max(0, X(v) - 20)), 90);
  }
  function TL_rand(seed) { let a = seed; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; }

  /* ---------- heatmap ---------- */
  const RAMP = {
    light: ['#e2e2e8', '#c6c6cf', '#a9a9b5', '#8a8a96', '#6a6a76', '#45454f', '#14141a'],
    dark: ['#2c2c33', '#45454f', '#5e5e69', '#7c7c88', '#a3a3ae', '#cacad2', '#f4f4f6'],
  };
  function isDark() { return css('color-scheme') === 'dark' || getComputedStyle(document.documentElement).colorScheme === 'dark'; }

  function heatmap(wrap, opts) {
    // opts: { xAxis:{key,label,vals}, yAxis, cells: Map("x|y" -> score), best:{x,y}, fmt, onPick(x,y) }
    wrap.innerHTML = '';
    const box = document.createElement('div'); box.className = 'heat-wrap';
    const cv = document.createElement('canvas'); box.appendChild(cv);
    const tip = document.createElement('div'); tip.className = 'tip hidden'; box.appendChild(tip);
    wrap.appendChild(box);
    const legend = document.createElement('div'); legend.className = 'heat-legend';
    wrap.appendChild(legend);
    const { xAxis, yAxis, cells } = opts;
    const scores = [...cells.values()].filter(Number.isFinite);
    const lo = Math.min(...scores), hi = Math.max(...scores);
    legend.innerHTML = `<span>Worse (${scores.length ? opts.fmt(lo) : '–'})</span><span class="ramp"></span><span>Better (${scores.length ? opts.fmt(hi) : '–'})</span><span class="nodata"></span><span>Not tried or too few trades</span>`;
    let geo = null;
    function draw() {
      const W = box.clientWidth || 500, left = 54, bottom = 38, top = 6, right = 6;
      const cellH = Math.max(10, Math.min(30, 260 / yAxis.vals.length));
      const H = top + bottom + cellH * yAxis.vals.length;
      const dpr = window.devicePixelRatio || 1;
      cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + 'px';
      const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const cw = (W - left - right) / xAxis.vals.length;
      const ramp = isDark() ? RAMP.dark : RAMP.light, surf = css('--surface'), nod = css('--surface-3');
      geo = { left, top, cw, ch: cellH, W, H };
      for (let yi = 0; yi < yAxis.vals.length; yi++) for (let xi = 0; xi < xAxis.vals.length; xi++) {
        const v = cells.get(xAxis.vals[xi] + '|' + yAxis.vals[yi]);
        const x = left + xi * cw, y = top + (yAxis.vals.length - 1 - yi) * cellH;
        let col = nod;
        if (Number.isFinite(v)) { const t = hi > lo ? (v - lo) / (hi - lo) : 1; col = ramp[Math.min(ramp.length - 1, Math.floor(t * ramp.length))]; }
        g.fillStyle = col;
        g.fillRect(x, y, Math.max(1, cw - (cw > 6 ? 1 : 0)), cellH - 1);
      }
      if (opts.best) {
        const xi = xAxis.vals.indexOf(opts.best.x), yi = yAxis.vals.indexOf(opts.best.y);
        if (xi >= 0 && yi >= 0) {
          const bx = left + xi * cw, by = top + (yAxis.vals.length - 1 - yi) * cellH;
          g.lineWidth = 5; g.strokeStyle = css('--surface'); g.strokeRect(bx - 1, by - 1, cw + 1, cellH + 1);
          g.lineWidth = 2.5; g.strokeStyle = css('--ink'); g.strokeRect(bx - 1, by - 1, cw + 1, cellH + 1);
        }
      }
      g.fillStyle = css('--muted'); g.font = '11px ' + FONT;
      g.textAlign = 'center'; g.textBaseline = 'top';
      const xEvery = Math.ceil(xAxis.vals.length / Math.max(1, Math.floor((W - left) / 38)));
      xAxis.vals.forEach((v, i) => { if (i % xEvery === 0) g.fillText(String(v), left + i * cw + cw / 2, top + yAxis.vals.length * cellH + 4); });
      g.fillStyle = css('--ink-2'); g.font = '600 11.5px ' + FONT;
      g.fillText(xAxis.label, left + (W - left - right) / 2, H - 15);
      g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillStyle = css('--muted'); g.font = '11px ' + FONT;
      const yEvery = Math.ceil(12 / cellH);
      yAxis.vals.forEach((v, i) => { if (i % yEvery === 0) g.fillText(String(v), left - 6, top + (yAxis.vals.length - 1 - i) * cellH + cellH / 2); });
      g.save(); g.translate(11, top + yAxis.vals.length * cellH / 2); g.rotate(-Math.PI / 2);
      g.textAlign = 'center'; g.fillStyle = css('--ink-2'); g.font = '600 11.5px ' + FONT;
      g.fillText(yAxis.label, 0, 0); g.restore();
    }
    function hit(ev) {
      const r = cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      const xi = Math.floor((x - geo.left) / geo.cw), yiFromTop = Math.floor((y - geo.top) / geo.ch);
      const yi = yAxis.vals.length - 1 - yiFromTop;
      if (xi < 0 || xi >= xAxis.vals.length || yi < 0 || yi >= yAxis.vals.length) return null;
      return { xi, yi, x, y };
    }
    cv.addEventListener('mousemove', (ev) => {
      const h = hit(ev);
      if (!h) { tip.classList.add('hidden'); return; }
      const xv = xAxis.vals[h.xi], yv = yAxis.vals[h.yi], v = cells.get(xv + '|' + yv);
      tip.innerHTML = `${esc(xAxis.label)}: <b>${xv}</b><br>${esc(yAxis.label)}: <b>${yv}</b><br>${v == null ? 'Not tried' : Number.isFinite(v) ? 'Best score here: <b>' + opts.fmt(v) + '</b>' : 'Too few trades'}${opts.onPick && Number.isFinite(v) ? '<br><span class="muted">Click to view</span>' : ''}`;
      tip.classList.remove('hidden');
      const tx = Math.min(h.x + 12, geo.W - tip.offsetWidth - 4);
      tip.style.left = Math.max(0, tx) + 'px'; tip.style.top = Math.max(0, h.y - tip.offsetHeight - 8) + 'px';
      cv.style.cursor = opts.onPick && Number.isFinite(v) ? 'pointer' : 'default';
    });
    cv.addEventListener('mouseleave', () => tip.classList.add('hidden'));
    cv.addEventListener('click', (ev) => {
      const h = hit(ev); if (!h || !opts.onPick) return;
      const xv = xAxis.vals[h.xi], yv = yAxis.vals[h.yi];
      if (Number.isFinite(cells.get(xv + '|' + yv))) opts.onPick(xv, yv);
    });
    draw();
    const ro = new ResizeObserver(() => draw()); ro.observe(box);
    const onTheme = () => draw();
    document.addEventListener('tl-theme', onTheme);
    return { redraw: draw };
  }

  /* ---------- simple multi-line chart (comparisons, live) ---------- */
  function lineChart(el, legendEl) {
    const h = makeChart(el, () => api.recolor());
    let lines = [];
    const api = {
      chart: h.chart,
      set(list, { log = true } = {}) {
        for (const l of lines) h.chart.removeSeries(l.s);
        lines = list.map((x, k) => ({ ...x, k, s: h.chart.addLineSeries({ color: css(x.color || SLOTS[k]), lineWidth: x.width || 2, lineStyle: x.dash ? 2 : 0, priceLineVisible: false, lastValueVisible: false }) }));
        lines.forEach(l => l.s.setData(l.pts));
        h.chart.priceScale('right').applyOptions({ mode: log ? 1 : 0 });
        h.chart.timeScale().fitContent();
        if (legendEl) legendEl.innerHTML = lines.map(l => `<span class="li"><i class="sw ${l.dash ? 'dash' : ''}" style="color:${css(l.color || SLOTS[l.k])}"></i>${esc(l.label)}</span>`).join('');
      },
      recolor() { lines.forEach(l => l.s.applyOptions({ color: css(l.color || SLOTS[l.k]) })); if (legendEl) api.set(lines.map(({ s, ...rest }) => rest)); },
      dispose() { h.dispose(); },
    };
    return api;
  }

  window.TLCharts = { Results, meaning, heatmap, lineChart, makeChart, restyleAll, luckPanel, fmt, esc, css, SLOTS, T };
})();
