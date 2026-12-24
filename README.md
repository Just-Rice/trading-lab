# Trading Lab

Build a stock-trading robot, tune it on real US market prices, and then test it live with practice money.

**Live site:** https://just-rice.github.io/trading-lab/

It's plain HTML, CSS and JavaScript, with no build step and no server. Charts use [lightweight-charts](https://github.com/tradingview/lightweight-charts) by TradingView, kept in `js/vendor/`. After the first visit the page also opens with no connection, using the last prices it saw (`sw.js`).

## What's in it

There are four pages: **Test**, **My robots**, **Live** and **Play**. Test asks one question as a sentence ("If Crash shield had run $10,000 in the S&P 500 since 2001, you would have…"). Tap any underlined word to change it. Everything else sits in sections you open.

- **Find better settings** tries every combination of a robot's "dials", or a random sample when there are too many, on the older years only. The later years stay under a red seal. **Open the exam** shows how the winner did on years it never saw, then you keep the original settings or use the new ones. It also shows a map of every setting it tried and the ten best.
- **Build your own** is a rule builder. You write BUY and SELL rules from dropdown ingredients: prices, averages, highs and lows, bands, RSI, % change, volume and position details. Rules combine with ALL/ANY.
  - Any number in a rule can become a dial that the search is allowed to turn.
  - There are safety settings for stop-loss, take-profit, trailing stop, time limit and money per trade.
  - The built-ins are editable recipes made the same way: **Crash shield (researched)**, trend following, momentum breakout and buy the dip. The Crash shield came out of the study in [`research/`](research/). Over 2000–2026 it earned about the same as holding with much smaller crashes, but it trailed holding in 2021–2026.
- **A portfolio** holds several funds at once: US and international stocks, government and corporate bonds, gold, silver, commodities, real estate and sectors. It can be a **fixed mix**, a **trend-protected mix**, or **momentum rotation** (hold the funds that have risen most). Ready-made choices include the researched Balanced and Steady mixes, momentum rotation, 60/40 and the permanent portfolio. It has the same search and sealed exam as single stocks, forward tests, and daily-bot support (rebalanced on the first trading day of each month).
- **Boost bots** (under A portfolio) hold up to 2x the S&P 500 while it is trending up, and T-bills otherwise, using SPY, the 2x fund SSO and the T-bill fund BIL. There are three researched presets: Gentle (1.5x), Smooth (volatility steering) and Moderate (2x). History before the real funds existed (SSO 2006, UPRO 2009, BIL 2007) is simulated from SPY and T-bill rates, with the real funds' costs.
- **Crash trigger** (optional, for boost bots) sells when the S&P 500 falls a set % during a day. The daily bot uses real stop orders for it.
- **History back to 1926** comes from Ken French's research data (the whole US market with dividends, T-bills and a simulated 2x version), with eras such as the Great Depression in the years menu of the sentence.
- **Taxes** gives an estimate of US capital-gains tax (short-term and long-term rates, losses offsetting gains) for robots and for holding.
- **How much was luck?** runs 300 alternative histories built by shuffling year-long chunks of real days, and reports how often the robot beat holding.
- **Alerts** send phone notifications through ntfy.sh (a free app with no account) when the daily bot or Live watch trades. The daily bot needs the `NTFY_TOPIC` secret.
- **Stop everything** stops Live watch, cancels every order and sells every position on the Alpaca practice account, and helps you pause the daily bot on GitHub. It counts what is still on, offers the next step for each, and checks until the count is 0.
- **Beat the robot** (the Play tab) is a game: trade a hidden stretch of history day by day against a robot and just holding.
- **Replay** shows the robot trading day by day, with play, pause, speed and a scrubber.
- **My robots** keeps what you save in your browser. You can compare up to five at once, and download or load everything as a backup file. Anything you delete can be brought back for 30 days.
- **Live** has four options:
  1. **Forward tests** lock an algorithm's settings and score it only on days after the lock.
  2. **Live watch** streams real prices during market hours from a free [Finnhub](https://finnhub.io) key or your Alpaca account. The robot decides on "today so far". Keys are typed into the page and stay in the browser.
  3. **Alpaca practice account:** live watch can send its orders to your free Alpaca paper account instead of a pretend one.
  4. **Automatic daily bot:** a GitHub Action trades your locked-in algorithms on the Alpaca paper account every weekday. Each bot has a budget, in dollars or as a % of the account, which can be changed later from the Live page. If it misses its run on a trading day, the page says so.

## How the simulation works

- Decisions are made at each day's close, and trades happen at the next day's open, so the robot never uses a price it couldn't have known.
- Stop-loss, trailing stop and take-profit are checked against each day's low and high. They fill at the level, or at the open if the price gapped past it.
- Each trade pays a fee and slippage (both adjustable).
- The robot only buys (no short selling). It trades one stock at a time and holds uninvested cash, which earns nothing.
- Prices are adjusted for splits and dividends, for the robot and for buy & hold alike.

The same engine (`js/core.js`) runs in the page, in the search's Web Worker and in the daily bot, so all three behave identically.

## Design rules

- One typeface (Schibsted Grotesk), black on white, one big number per page. Grey always means "just holding".
- Red means the exam: the years a robot has never seen. Nothing else is red, not even losses.
- The black block at the top means something just changed or something needs you. It is always in that place, says what happened with real names, counts and dates, and carries the way back (Undo) or the next step (`js/notice.js`).
- Nothing you can undo asks "are you sure?". Only selling does.
- Every failure says what still works.

## Files

| Path | What it does |
|---|---|
| `index.html`, `css/styles.css` | The page |
| `js/core.js` | Indicators, rules, the simulator, scores, the search over settings, live decisions |
| `js/tuner-worker.js` | The search for better settings, run in the background |
| `js/exam.js` | The sealed exam |
| `js/notice.js` | The black block at the top of the page |
| `js/charts.js` | The results panel, replay and heatmap |
| `js/builder.js` | The rule builder |
| `js/app.js` | The sentence, One stock, Build your own, My robots, and starting up |
| `js/portfolio.js` | A portfolio |
| `js/game.js` | Play: the Beat the robot game |
| `js/live.js`, `js/alpaca.js`, `js/finnhub.js` | The Live page, the Alpaca paper-trading client and the Finnhub live-price client |
| `sw.js` | Keeps a copy of the page and its prices for when there is no connection |
| `tests/smoke.js` | Opens every page at two sizes, then breaks things on purpose and checks the way out |
| `scripts/update_data.py` | Downloads daily prices for 61 stocks and funds from Yahoo Finance into `data/`, simulates early history for SSO, UPRO and BIL, and builds the 1926 series from Ken French's data |
| `scripts/auto-trade.js` | The automatic daily bot |
| `research/` | The studies behind the Crash shield, the portfolio mixes and the boost bots, with methods and results |
| `live/bot.json` | What the daily bot trades (made on the Live page) |
| `live/auto-log.json`, `live/auto-state.json` | What the bot did, and its open positions |

## GitHub Actions

- **Update prices and publish** (`.github/workflows/pages.yml`) runs on every push and every weeknight at 22:30 UTC. It refreshes `data/` and deploys the site to GitHub Pages.
- **Automatic daily bot** (`.github/workflows/auto-trade.yml`) runs weekdays at 15:00 UTC (11am New York in summer, 10am in winter).
  - It needs two repository secrets, `ALPACA_KEY_ID` and `ALPACA_SECRET_KEY`. An optional third, `NTFY_TOPIC`, turns on phone alerts.
  - It does nothing while `live/bot.json` has `"enabled": false`.

Only Alpaca's **paper** (practice) address is ever used. This is a learning tool, not financial advice.
