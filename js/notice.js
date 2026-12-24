/* The black block at the top of every page. It says what just happened or what
 * needs you, always in the same place, with the way back (Undo) or the next step.
 *
 *   show(n)          something just changed. Replaces the last one of these.
 *   stand(id, n)     a problem that lasts (no connection, a missed run). Stays until clear(id).
 *
 * n = { title, body, actions: [{ label, run, href }], brief }  title and body are plain text.
 * A notice with an action waits for you; the rest, and brief ones, leave by themselves. */
(function () {
  'use strict';
  const el = document.getElementById('notice');
  const standing = new Map();
  const LINGER = 6000, LINGER_ACTION = 20000;
  let now = null, timer = 0;

  function draw() {
    const last = [...standing.values()].pop(), n = now || last;
    el.innerHTML = '';
    el.classList.toggle('on', !!n);
    if (!n) return;
    const text = document.createElement('div');
    text.className = 'notice-text';
    const title = document.createElement('strong');
    title.textContent = n.title;
    text.append(title);
    if (n.body) { const p = document.createElement('p'); p.textContent = n.body; text.append(p); }
    const acts = document.createElement('div');
    acts.className = 'notice-acts';
    for (const a of n.actions || []) {
      const b = document.createElement(a.href ? 'a' : 'button');
      b.className = 'notice-btn'; b.textContent = a.label;
      if (a.href) { b.href = a.href; b.target = '_blank'; b.rel = 'noopener'; }
      b.addEventListener('click', () => { if (n === now) { now = null; clearTimeout(timer); draw(); } if (a.run) a.run(); });
      acts.append(b);
    }
    if (n === now) {
      const x = document.createElement('button');
      x.className = 'notice-x'; x.textContent = '×'; x.setAttribute('aria-label', 'Close this message');
      x.addEventListener('click', () => { now = null; clearTimeout(timer); draw(); });
      acts.append(x);
    }
    el.append(text, acts);
  }

  function show(n) {
    now = typeof n === 'string' ? { title: n } : n;
    clearTimeout(timer);
    const acts = now.actions && now.actions.length;
    if (!acts || now.brief) timer = setTimeout(() => { now = null; draw(); }, acts ? LINGER_ACTION : LINGER);
    draw();
  }
  function stand(id, n) { standing.delete(id); standing.set(id, n); draw(); }
  function clear(id) { if (standing.delete(id)) draw(); }

  window.TLNotice = { show, stand, clear, has: (id) => standing.has(id) };
})();
