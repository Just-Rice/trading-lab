// Smoke test: opens every page at a phone and a desktop size, then breaks things on purpose
// (no connection, a full browser, a refused sale, a missed run) and checks the page says so
// and offers a way out. No outside service is called: GitHub and Alpaca are played by this file.
//
//   npm install --no-save playwright && npx playwright install chromium
//   node tests/smoke.js            all of it
//   node tests/smoke.js undo stop  only the checks whose name contains one of these words
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESKTOP = { viewport: { width: 1366, height: 900 } };

const server = http.createServer((req, res) => {
  let file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  });
});
let url, browser;

/* A page with its own storage. Options: github (what live/*.json says), alpaca (a pretend account),
 * now (the time the page thinks it is), saved (local storage to start with), sw (allow the offline copy). */
async function open({ size = DESKTOP, github = {}, alpaca, now, saved = {}, sw = false, before } = {}) {
  const ctx = await browser.newContext({ ...size, locale: 'en-US', timezoneId: 'America/New_York', serviceWorkers: sw ? 'allow' : 'block' });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort()); // decoration; a blocked font host is fine
  await ctx.route(/raw\.githubusercontent\.com/, r => {
    const name = r.request().url().match(/live\/([\w-]+)\.json/)[1];
    const body = { bot: { enabled: false, bots: [] }, 'auto-log': [], ...github }[name];
    return body === null ? r.abort() : r.fulfill({ json: body, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await ctx.route(/alpaca\.markets/, r => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const { status = 200, json } = alpaca(r.request().method(), new URL(r.request().url()).pathname);
    return r.fulfill({ status, json, headers: cors });
  });
  if (now) await page.clock.setFixedTime(new Date(now));
  await page.addInitScript(s => { for (const [k, v] of Object.entries(s)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, saved);
  if (before) await before(page, ctx);
  await page.goto(url, { waitUntil: 'load' });
  return { page, ctx, errors, notice: () => page.innerText('#notice') };
}
const ready = (page) => page.waitForFunction(() => /^\$\d/.test(document.getElementById('heroNum').textContent), null, { timeout: 20000 });
const see = (page, text, where = 'body') => page.waitForFunction(([t, w]) => document.querySelector(w).innerText.includes(t), [text, where], { timeout: 20000 });
const press = (page, name, where = 'body') => page.locator(where).getByRole('button', { name, exact: true }).locator('visible=true').first().click();

async function everyPage(size) {
  const { page, errors } = await open({ size });
  await ready(page);
  const wide = [];
  const look = async (name) => {
    await page.waitForTimeout(700);
    const [w, room] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    if (w > room) wide.push(`${name} (${w}px wide in ${room}px)`);
  };
  for (const kind of ['auto', 'portfolio', 'custom']) {
    await page.click(`.kinds [data-go=${kind}]`); await look(kind);
    await page.evaluate(() => document.querySelectorAll('main details').forEach(d => { d.open = true; })); await look(kind + ', all sections open');
  }
  for (const nav of ['saved', 'live', 'game']) { await page.click(`[data-nav=${nav}]`); await look(nav); }
  await page.click('.foot [data-go=guide]'); await look('guide');
  assert.deepStrictEqual(wide, [], 'scrolls sideways');
  assert.deepStrictEqual(errors, []);
}

const KEYS = { 'tradinglab.alpaca': JSON.stringify({ key: 'PKTEST', secret: 'test' }) };
const BOT = { enabled: true, bots: [{ name: 'Crash shield', sym: 'SPY', budget: 5000, budgetType: 'usd', strategy: { params: {} } }] };
const ran = (day) => ({ time: `${day}T15:04:00Z`, action: 'hold', name: 'Crash shield', sym: 'SPY', why: 'Nothing to do' });

const checks = {
  'every page, phone': () => everyPage(PHONE),
  'every page, desktop': () => everyPage(DESKTOP),

  async 'same holding total everywhere'() {
    const { page } = await open();
    await ready(page);
    const [final, hold, diff] = await page.evaluate(() => {
      const n = (s) => +s.replace(/[^\d]/g, '');
      return [n(document.getElementById('heroNum').textContent), n(document.querySelector('#aResults .r-bh').textContent), n(document.getElementById('heroMeaning').textContent.match(/\$([\d,]+)/)[1])];
    });
    assert.ok(Math.abs(Math.abs(final - hold) - diff) <= 1, `${final}, ${hold} and ${diff} don't add up`);
  },

  async 'sealed exam: open, keep, undo'() {
    const { page, errors } = await open();
    await ready(page);
    await page.click('#aRun');
    await page.waitForSelector('#aExam .seal');
    assert.strictEqual(await page.locator('#aExam .stat.red').first().isVisible(), false, 'exam numbers show before it is opened');
    await press(page, 'Open the exam');
    assert.ok(await page.locator('#aExam .stat.red').first().isVisible());
    await press(page, 'Keep the original settings');
    await see(page, 'Kept the original settings.', '#notice');
    assert.strictEqual(await page.locator('#aExam').isVisible(), false);
    await press(page, 'Undo');
    assert.ok(await page.locator('#aExam .stat.red').first().isVisible(), 'undo goes back to the opened exam');
    await page.click('[data-nav=saved]');
    await see(page, 'None yet', '#sAlgos');
    assert.deepStrictEqual(errors, []);
  },

  async 'sealed exam for a portfolio'() {
    const { page, errors } = await open();
    await ready(page);
    await page.click('.kinds [data-go=portfolio]');
    await page.selectOption('#pStrat', await page.evaluate(() => TL.PORTFOLIOS.find(p => p.mode !== 'fixed').id));
    await page.click('#pRun');
    await page.waitForSelector('#pExam .seal', { timeout: 60000 });
    await press(page, 'Open the exam');
    await press(page, 'Use the new settings');
    await see(page, 'now uses the new settings', '#notice');
    await press(page, 'Undo');
    assert.ok(await page.locator('#pExam .stat.red').first().isVisible());
    assert.deepStrictEqual(errors, []);
  },

  async 'delete and undo, then bring back from the bin'() {
    const { page, errors } = await open();
    await ready(page);
    await press(page, 'Save to My robots');
    await page.click('[data-nav=saved]');
    await see(page, '1 saved robot');
    await press(page, 'Delete', '#sList');
    await see(page, 'is deleted.', '#notice');
    await press(page, 'Undo');
    await see(page, '1 saved robot');
    await press(page, 'Delete', '#sList');
    await page.reload(); await ready(page).catch(() => {});
    await page.click('[data-nav=saved]');
    await press(page, 'Bring it back');
    await see(page, '1 saved robot');
    assert.deepStrictEqual(errors, []);
  },

  async 'undo a removed rule'() {
    const { page } = await open();
    await ready(page);
    await page.click('.kinds [data-go=custom]');
    await page.waitForSelector('.rule');
    const n = await page.locator('.rule').count();
    await page.locator('.rule .x').first().click();
    assert.strictEqual(await page.locator('.rule').count(), n - 1);
    await press(page, 'Undo');
    assert.strictEqual(await page.locator('.rule').count(), n);
  },

  async 'browser refuses to save'() {
    const { page } = await open({ before: (p) => p.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; }) });
    await ready(page);
    await press(page, 'Save to My robots');
    await page.waitForFunction(() => /download a backup/i.test(document.getElementById('notice').innerText + ''), null, { timeout: 30000 });
  },

  async 'no connection on the first visit, then back'() {
    let down = true;
    const { page, notice } = await open({ before: (p) => p.route('**/data/**', r => down ? r.abort() : r.continue()) });
    await see(page, "The prices didn't load.", '#notice');
    down = false;
    await press(page, 'Try again');
    await ready(page);
    assert.strictEqual(await notice(), '');
  },

  async 'no connection later: the saved copy opens'() {
    const { page, ctx } = await open({ sw: true });
    await ready(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); await ready(page);
    await ctx.setOffline(true);
    await page.reload(); await ready(page);
    await see(page, 'No connection. Prices stop at', '#notice');
    // A stock that was never opened has no saved copy: say so where the answer would be.
    await page.selectOption('#mSym', 'AAPL');
    await page.waitForFunction(() => document.getElementById('heroNum').textContent === '–');
    await press(page, 'Play a hidden year while you wait');
    await page.click('#gStart');
    await page.waitForSelector('#gBuy', { state: 'visible' });
    await ctx.setOffline(false);
    await see(page, 'Connected again.', '#notice');
  },

  async 'missed run: during market hours, after it, and on a holiday'() {
    const github = { bot: BOT, 'auto-log': [ran('2026-12-21')] };
    const day = await open({ github, now: '2026-12-22T18:20:00Z' });
    await see(day.page, "It's 1:20pm in New York and the daily robot hasn't run.", '#notice');
    assert.match(await day.notice(), /due at about 10am/);
    await press(day.page, 'Leave it until Wednesday');
    assert.strictEqual(await day.notice(), '');
    const night = await open({ github, now: '2026-12-22T23:00:00Z' });
    await see(night.page, "The daily robot didn't run today.", '#notice');
    const summer = await open({ github: { bot: BOT, 'auto-log': [ran('2026-07-13')] }, now: '2026-07-14T18:20:00Z' });
    await see(summer.page, 'due at about 11am', '#notice');
    for (const quiet of [{ now: '2026-12-25T18:20:00Z' }, { now: '2026-12-22T15:30:00Z' }, { now: '2026-12-21T18:20:00Z' }]) {
      const p = await open({ github, ...quiet });
      await ready(p.page); await p.page.waitForTimeout(500);
      assert.strictEqual(await p.notice(), '', `should be quiet at ${quiet.now}`);
    }
  },

  async 'stop everything: a refused sale, then the daily robot'() {
    const github = { bot: BOT, 'auto-log': [ran('2026-12-22')] };
    const held = { SPY: 7, GLD: 3 }; let refuse = true; const sent = [];
    const alpaca = (method, where) => {
      sent.push(`${method} ${where}`);
      const sym = (where.match(/positions\/(\w+)/) || [])[1];
      if (where.endsWith('/account')) return { json: { equity: '100000', cash: '90000', buying_power: '90000', last_equity: '100000' } };
      if (where.endsWith('/clock')) return { json: { is_open: true, next_open: '2026-12-23T14:30:00Z', next_close: '2026-12-22T21:00:00Z' } };
      if (method === 'DELETE' && sym) {
        if (sym === 'GLD' && refuse) return { status: 403, json: { message: 'insufficient qty available for order' } };
        delete held[sym]; return { json: { id: '1' } };
      }
      if (sym) return held[sym] ? { json: { symbol: sym, qty: String(held[sym]) } } : { status: 404, json: { message: 'position does not exist' } };
      if (where.endsWith('/positions')) return { json: Object.entries(held).map(([symbol, qty]) => ({ symbol, qty: String(qty), market_value: '1', unrealized_pl: '1', unrealized_plpc: '0', avg_entry_price: '1', current_price: '1' })) };
      return { json: [] };
    };
    const { page, ctx, errors } = await open({ github, alpaca, saved: KEYS });
    await ctx.route('https://github.com/**', r => r.fulfill({ body: 'GitHub', contentType: 'text/html' }));
    await ready(page);
    await page.click('[data-nav=live]');
    await see(page, 'Connected', '#alpStatus');
    await press(page, 'Stop everything');
    assert.ok(!sent.some(x => x.startsWith('DELETE')), 'one press must not sell');
    await press(page, 'Press again to stop everything');
    await see(page, 'things are still on.', '#killOut');
    await see(page, 'insufficient qty available', '#killOut');
    refuse = false;
    await press(page, 'Sell GLD again');
    await see(page, 'thing is still on.', '#killOut');
    const popup = page.waitForEvent('popup');
    await press(page, 'Pause the daily robot');
    assert.match((await popup).url(), /edit\/main\/live\/bot\.json/);
    assert.strictEqual(JSON.parse(await page.inputValue('#killOut textarea')).enabled, false);
    github.bot = { ...BOT, enabled: false };
    await page.waitForFunction(() => /^You pressed.*\n0\n/s.test(document.querySelector('.stop-now').innerText.trim()), null, { timeout: 25000 });
    await press(page, 'Turn the daily robot back on');
    assert.strictEqual(JSON.parse(await page.inputValue('#killOut textarea')).enabled, true);
    assert.deepStrictEqual(errors, []);
  },

  async 'play a round to the end'() {
    const { page, errors } = await open();
    await ready(page);
    await page.click('[data-nav=game]');
    await page.selectOption('#gLen', '126');
    await page.click('#gStart');
    await page.click('#gBuy'); await see(page, 'Cancel the buy', '#gBtns');
    await page.click('#gBuy'); assert.strictEqual(await page.innerText('#gBuy'), 'Buy');
    await page.click('#gBuy');
    await page.evaluate(() => { const b = document.getElementById('gNext'); for (let i = 0; i < 200; i++) b.click(); });
    await page.waitForSelector('#gEnd h2');
    await press(page, 'Play again');
    await page.waitForSelector('#gBuy', { state: 'visible' });
    assert.deepStrictEqual(errors, []);
  },
};

(async () => {
  await new Promise(r => server.listen(0, r));
  url = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch();
  const words = process.argv.slice(2);
  let failed = 0;
  for (const [name, check] of Object.entries(checks)) {
    if (words.length && !words.some(w => name.includes(w))) continue;
    try { await check(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n  ${(process.env.STACK ? e.stack : e.message).split('\n').slice(0, 12).join('\n  ')}`); }
    for (const c of browser.contexts()) await c.close();
  }
  await browser.close();
  server.close();
  process.exit(failed ? 1 : 0);
})();
