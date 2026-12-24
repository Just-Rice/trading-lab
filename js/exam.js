/* The sealed exam: the search's winner on the years it studied, with the later years
 * covered until you open them. Used for one stock and for portfolios. */
(function () {
  'use strict';
  const { fmt, esc } = window.TLCharts;

  const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const word = (n) => WORDS[n] || String(n);
  const monthYear = (day) => new Date(day * 864e5).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  function howLong(days) {
    const y = days / 365.25, n = Math.round(y);
    if (y < 1.5) { const m = Math.max(1, Math.round(y * 12)); return { round: m === 12 ? 'year' : `${word(m)} months`, about: m === 12 ? 'A year' : `${word(m)} months` }; }
    return { round: `${word(n)} years`, about: `${y < n - 0.08 ? 'nearly ' : y > n + 0.08 ? 'over ' : ''}${word(n)} years` };
  }
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  function studied(a, h) {
    const more = a.cagr > h.cagr, safer = a.maxDD < h.maxDD;
    if (more && safer) return 'On the years it studied, this robot beats holding on growth and on its worst drop. That is the easy part.';
    if (more) return 'On the years it studied, this robot made more than holding. That is the easy part.';
    if (safer) return 'On the years it studied, it made less than holding, with a smaller worst drop. That is the best it could find.';
    return 'Even on the years it studied, it did worse than holding. That is the best it could find.';
  }

  // The verdict, from the two things that matter: money made and how bad it got.
  function verdict(a, h) {
    const more = a.cagr >= h.cagr, safer = a.maxDD <= h.maxDD, d = `${fmt.pctPlain(a.maxDD, 0)} against ${fmt.pctPlain(h.maxDD, 0)}`;
    if (a.cagr <= 0) return { passed: false, title: h.cagr > 0 ? 'It lost money. Doing nothing made some.' : 'It lost money. So did doing nothing.', text: `It looked good on the years it studied, then fell apart on years it had not seen. That usually means it memorized the past. Its worst drop was ${d} for holding.` };
    if (more && safer) return { passed: true, title: 'It passed. More money, and a smaller drop.', text: `Its worst drop was ${d} for holding. That is rare here. Next, test it on days that haven't happened yet.` };
    if (more) return { passed: true, title: 'It made more money, with a bigger drop.', text: `Its worst drop was ${d} for holding. You would have needed the nerve to sit through it.` };
    return { passed: false, title: 'It made money. Doing nothing made more.', text: safer ? `Its worst drop was smaller, ${d}. That is insurance, and this is what it cost.` : `Its worst drop was ${d} for holding, so the insurance did not pay out.` };
  }

  // Two lines on a log scale, drawn as plain SVG so the seal can sit exactly on the exam years.
  function lines(robot, hold, split) {
    const n = robot.length, step = Math.max(1, Math.floor(n / 700)), all = [];
    for (let i = 0; i < n; i += step) all.push(robot[i], hold[i]);
    const lo = Math.log(Math.min(...all)), hi = Math.log(Math.max(...all));
    const path = (a, from, to) => {
      let d = '';
      for (let i = from; ; i = Math.min(to, i + step)) {
        d += `${d ? 'L' : 'M'}${(i / (n - 1) * 1000).toFixed(1)} ${(390 - (Math.log(a[i]) - lo) / (hi - lo || 1) * 380).toFixed(1)}`;
        if (i === to) return d;
      }
    };
    const line = (d, cls) => `<path class="${cls}" d="${d}" vector-effect="non-scaling-stroke"/>`;
    return `<svg viewBox="0 0 1000 400" preserveAspectRatio="none" aria-hidden="true">
      ${line(path(hold, 0, n - 1), 'hold')}${line(path(robot, 0, split), 'robot')}${line(path(robot, split, n - 1), 'robot tested')}</svg>`;
  }

  const stat = (label, a, h, cls = '') => `<div class="stat ${cls}"><span>${label}</span><b>${a}</b> <em>holding ${h}</em></div>`;

  /* m = { tried, days, robot, hold, split, toNow, train, trainHold, test, testHold, original, settings, opened,
   *       onOpen, onSeal, onKeep, onUse, onClose, more(el) } */
  function show(el, m) {
    const from = m.days[0], cut = m.days[m.split], to = m.days[m.days.length - 1];
    const span = howLong(to - cut), v = verdict(m.test, m.testHold), g = (x) => fmt.pct(x).replace(/^\+/, '');
    const at = m.split / (m.days.length - 1) * 100;
    el.className = 'exam' + (m.opened ? ' opened' : '');
    el.innerHTML = `
      <button class="linky ex-back" data-act="close">Back to the result</button>
      <div class="ex-head">
        <div class="if-sealed"><h2>Best of ${m.tried.toLocaleString('en-US')} tries. It has not seen ${m.toNow ? `the last ${span.round}` : `${fmt.year(cut)} to ${fmt.year(to)}`}.</h2><p>${studied(m.train, m.trainHold)}</p></div>
        <div class="if-opened"><h2 tabindex="-1">${v.title}</h2><p>${v.text}${m.original ? ` The original settings grew ${g(m.original.cagr)} a year here, with a ${fmt.pctPlain(m.original.maxDD, 0)} drop.` : ''}</p></div>
      </div>
      <div class="ex-key"><span class="robot">Robot</span><span class="hold">Just holding</span></div>
      <div class="ex-fig">
        ${lines(m.robot, m.hold, m.split)}
        <div class="seal-wrap" style="left:${at.toFixed(2)}%"><div class="seal"><strong>${cap(span.about)} the robot has never seen</strong><button class="ex-open" data-act="open">Open the exam</button></div></div>
      </div>
      <div class="ex-when"><span>${fmt.year(from)} to ${monthYear(cut)}</span><span>${fmt.year(cut)} to ${fmt.year(to)}: <span class="if-sealed">sealed</span><span class="if-opened">the exam</span></span></div>
      <button class="ex-open wide" data-act="open">Open the exam</button>
      <div class="stats">
        ${stat('Growth a year, years it studied', g(m.train.cagr), g(m.trainHold.cagr))}
        ${stat('Worst drop, years it studied', fmt.pctPlain(m.train.maxDD, 0), fmt.pctPlain(m.trainHold.maxDD, 0))}
        <p class="stat-wait if-sealed">Exam results appear here once you open it.</p>
        ${stat('Growth a year, exam', g(m.test.cagr), g(m.testHold.cagr), 'red if-opened')}
        ${stat('Worst drop, exam', fmt.pctPlain(m.test.maxDD, 0), fmt.pctPlain(m.testHold.maxDD, 0), 'red if-opened')}
      </div>
      <p class="hint">Settings: <b>${esc(m.settings)}</b></p>
      <div class="if-opened">
        <div class="btns">
          <button class="btn ${v.passed ? '' : 'primary'}" data-act="keep">Keep the original settings</button>
          <button class="btn ${v.passed ? 'primary' : ''}" data-act="use">Use the new settings</button>
          <button class="btn ghost" data-act="seal">Seal it again</button>
        </div>
        <div class="ex-more"></div>
      </div>`;
    const set = (open) => { el.classList.toggle('opened', open); el.querySelector('.seal').inert = open; };
    set(!!m.opened);
    const act = {
      open: () => { set(true); m.onOpen(); el.querySelector('.if-opened h2').focus({ preventScroll: true }); },
      seal: () => { set(false); m.onSeal(); el.scrollIntoView({ block: 'start' }); },
      keep: m.onKeep, use: m.onUse, close: m.onClose,
    };
    el.querySelectorAll('[data-act]').forEach(b => { b.onclick = act[b.dataset.act]; });
    m.more(el.querySelector('.ex-more'));
  }

  window.TLExam = { show };
})();
