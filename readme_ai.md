# TradedView (AI context)

**Read this first.** Kept short on purpose: the rules, the safety catches and what a session needs before
changing anything. How to install and run it is in [`README.md`](README.md).

## What it is
A self-hosted TradingView-style app for one user: TradingView-looking charts, the
user's watchlists, alerts (in the app, e-mail, Telegram), drawings (trend / horizontal / vertical lines), SMA,
Volume and the user's own dividend yield indicator - and the corporate bonds TradingView locked. Prices from
IBKR (IB Gateway), Yahoo and the Moscow Exchange. **Stand-alone**: it runs on any computer, or on a small Linux server as a systemd service, with IB Gateway
(optional) in Docker beside it (README.md "Running it on a server").

## Stack
SvelteKit 2 + Svelte 5 runes, Tailwind v4, adapter-node, better-sqlite3 (WAL), TradingView's
Lightweight Charts v5, `@stoqey/ib` for IBKR. Plain JavaScript with JSDoc types. Dev port **5190**
(`.claude/launch.json`).

## Rules (for anyone - or any AI session - changing the code)
1. `snake_case` for variables, properties and functions. Svelte 5 runes only (`$state`, `$derived`,
   `$effect`), no stores. JSDoc types. **LF line endings** (`.gitattributes`, `.editorconfig`).
2. **Commit after every change**, with the tests run first (`npm test`).
3. **Queries go in `src/lib/server/*` functions with tests, never written inside a route action** (a wrong
   column typed in an action can break every save, and no unit test runs it). Try every save on something NEW and on something ALREADY SAVED.
4. **Route tests**: `tests/helpers/routes.js` loads the real `src/routes/**` files against an in-memory
   database (never the real one): `route(file)`, `event({...})`, `act(mod, action, fields, o)`,
   `call(mod, 'GET', o)`, `through(o)` (the hook). `routes_wiring.test.js` fails when a page posts to a
   `?/action` that doesn't exist, fetches an `/api/...` with no route, or a route file doesn't load. A new
   route or action gets a test.
5. A new route or a `schema.js` change needs the dev server restarted (the database is opened once: until then
   a new column is missing - 25 Nov 2026 /api/events answered 500 "no such column: r.kind"). One dev server on the folder only
   (two sharing `.svelte-kit` left one answering 500 until `npx svelte-kit sync`).
6. `schema.js` is one JS template string: a SQL comment in it must not contain a backtick.
7. Svelte gotchas: set state in `queueMicrotask` from a `focusout` / `onblur` while a redraw
   removes the focused element (`state_unsafe_mutation`). Close a pop-up through `use:backdrop`
   (`lib/actions/backdrop.js`), never `e.target === e.currentTarget`. A `position: fixed` pop-up never goes
   inside a CSS transform.
8. SvelteKit's CSRF check stays ON (`vite.config.js`): the app has one address (`ORIGIN`).
9. **Server singletons live on `globalThis`** (the database, the IBKR connection, the timers): Vite's hot
   reload re-runs modules, and a second IBKR connection with the same client id is refused.
10. **Never place an order.** The IBKR connection is read-only: no order call exists in the code. Its client
    id (301, `IBKR_CLIENT_ID`) must differ from any other program's on the same gateway.
11. **Stand-alone**: nothing is imported from another folder. Settings come from the environment (`src/lib/server/config.js`, `.env.example`),
    never a fixed path.
12. **Never deploy without being asked**, and nothing is run on a server without its owner's OK - a
    read-only look included. A server's `.env` is never printed, sent or replaced. Passwords
    are typed by the user, never by Claude.
13. **Prices are stored in the main currency**: LSE pence become pounds when they come in (the user: "I
    actually prefer pounds instead of pence"). `symbols.price_div` (100 for a pence symbol) is applied to
    prices AND dividends at the source; imported TradingView alerts and drawings are divided too.
14. Telegram is written but **OFF** in Settings until the user turns it on (`telegram_enabled`). While off
    nothing is sent, the test button included.

## The login
One user, one password (scrypt hash in `options`), a session cookie `tdv_session` (httpOnly, 30 days, the
database keeps only its sha256). `hooks.server.js` `handle` sends anything not signed in to `/login` (an `/api`
call gets 401). Wrong passwords: 5 per address and 20 in all per 15 minutes. The password is set with
`npm run set-password`; in `npm run dev` from this computer the login page can set the first one. With
`TDV_DEV_NO_LOGIN=1` in `.env`, `npm run dev` lets this computer in without a password (never the built app:
`server/is_dev.js`).

## Where the code is
- `src/lib/server/`:
  - `config.js` (environment), `db.js` (the database, on globalThis), `schema.js` (the only schema),
    `auth.js` (login, sessions), `settings.js` (settings with defaults; secrets in `options`), `is_dev.js`.
  - `services.js`: background work started once from `hooks.server.js` `init`. A module registers its own
    (`register_service`) - `hooks.server.js` imports ibkr / quotes / notify / holdings so they register.
    **A hot reload does NOT restart them**: after changing quotes / alerts / ibkr code, restart the dev server.
  - `symbols.js` (TradingView names -> Yahoo / Moscow Exchange / FRED / IBKR, `resolve_symbol`),
    `sources/` (yahoo, moex, fred, http with the no-network-in-tests guard, `units.js` pence -> pounds),
    `ibkr.js` (read-only IB Gateway client, on globalThis), `bars.js` (the bar cache, 4h / W / M built
    from 1h / 1D, `apply_price` incl. a candle for a day Yahoo's bars don't have yet), `quotes.js` (every
    30s: the chart's, the open list's and the alert symbols' prices -> `quotes`, today's bar, the live feed,
    the alert engine), `live.js` (the SSE feed).
  - `watchlists.js`, `drawings.js`, `alerts.js` (the engine, pure checks tested), `notify.js` (e-mail /
    Telegram for fired alerts, the IBKR-lost note), `gmail.js` (send only), `telegram.js` (off unless on),
    `holdings.js` (Holdings from IBKR positions, their lines, buy days, fills, `position_of`; bond contracts
    by ISIN on connect), `events.js` (dividend and earnings dates for the D / E markers), `fundamentals.js`
    (key stats, EPS, the income statement, the dividend figures for the details panel), `splits.js` (splits
    the price source misses: found on another listing / from the jump, prices adjusted as read), `rns.js`
    (London announcements from Investegate: News, payment dates, declared dividends, results days, holdings'
    alerts; `financials_of` for the Financials page), `rns_reader.js` (Claude reads them: importance, summary, kind,
    a results announcement's figures - only important ones told; results read for figures only on "Read them"), `notes.js`
    (the user's notes), `import_tv.js`,
    `search.js`, `chart_setting.js` (incl. each timeframe's zoom), `settings_page.js`, `api.js` (the JSON
    routes' wrapper).
- `src/lib/indicators/`: `index.js` (SMA, Volume, the registry, `clean_inputs`), `dividend_yield.js` (the
  user's Pine script, ported bar for bar - tested against TradingView's 9.43 / 4.00 / 9.43 / 4.00 on DEC).
- `src/lib/chart/`: `drawings_layer.js` (the lightweight-charts primitive that draws the lines and finds the
  one under the mouse; hands on buy days), `events_layer.js` (the D / E markers), `time_map.js` (time <->
  bar index, `bar_index_at`), `format.js`, `timeframes.js`.
- `src/lib/components/`: `chart/chart_view.svelte` (the chart, legends, the mouse for drawings),
  `watchlist_panel`, `symbol_details` (price, position, News, Notes, key stats, EPS, dividends, income
  statement), `news_panel` (the News tab), `rns_item` (one announcement, shared),
  `symbol_search`, `alert_dialog`, `alerts_panel`, `indicator_settings`,
  `drawing_settings`, `dialog`, `ui/icon` (TradingView-style icons drawn here).
- `src/lib/figures.js`: the announcements' figures and Yahoo's statement lines as the E card and the Financials
  page show them (pure, tested).
- `src/routes/`: `+page.svelte` (the whole chart page; `ssr = false`), `financials/[symbol]` (Financials), `login`, `settings`
  (+ `gmail/callback`), `symbols` (Fix symbols), `api/` (bars, events, watchlists, drawings, alerts, symbols,
  settings, status, live).
- `scripts/`: `set_password.js`, `import_tradingview.js` (`npm run import-tradingview`, re-runnable).
- `import/tradingview/`: SAMPLE data in TradingView's format - 10 well-known stocks in two watchlists, alerts,
  drawings, starred lists, no bonds - and the dividend yield Pine source. `tests/import_tv.test.js` checks the
  import against it. Replace with your own (README.md).
- `tests/`: `node --test`. `tests/helpers/` has the route loader and the in-memory database. No test may use
  the network (`sources/http.js`, `gmail.js`, `telegram.js` refuse under `node --test`).

## Gotchas found here
- lightweight-charts: set the first view with `barSpacing` + `scrollToRealTime()`, not a logical range - before
  the chart has its size, a range makes it show everything. Pane sizes with `setStretchFactor` (proportions).
- Yahoo: London daily bars can lag a day behind its quotes (SEIT 24 Nov 2026: bars to the 20th, quote the
  23rd's close) - `apply_price` makes that day's candle from the quote. Its `fulldayChange` disagreed with
  TradingView (DEC -0.05 vs -0.10): the change is worked out from `chartPreviousClose`.
- The chart page reads its starting data once (`untrack`): in development a hot reload re-uses the first
  page's data, so the chart can show the previous symbol until a full reload.
- The browser tool's "type" inserts text without key presses: the chart's type-to-search needs real keys.
- IBKR (checked 24 Nov 2026): bonds are found by the issuer's bonds + ISIN (not by ISIN / CUSIP); London
  PRICES come in pence (priceMagnifier 100, divided) but AVERAGE COSTS in pounds (not divided); this login has
  delayed London data, so stocks stay on Yahoo and IBKR streams only the IBKR-only symbols (bonds).
- The heshiming/ibga gateway container: an old image can restart in a loop after signing in; `docker compose
  pull` then `docker compose up -d` fixes it.
  `scripts/ibkr_probe.js` (read-only, client id 309) shows what IBKR sends.
- lightweight-charts moves the price with a drag only while the price scale's autoScale is OFF, decided as the
  drag starts (`chart_view.svelte` `start_pan` turns it off first). A browser tool's drag sends only two
  moves - too few to test a pan; dispatch a dozen from the page instead.
- Yahoo's quoteSummary and its earnings calendar need a cookie (from fc.yahoo.com) + a crumb
  (`/v1/test/getcrumb`) - `sources/yahoo.js` `session`. Its earnings calendar stops in May 2025; later dates
  come one at a time from calendarEvents and are kept. It gives only the NEXT payment date, so past dividends
  have none until the app has seen them.
- The user's own TradingView Bought / Sold lines are not used (24 Nov 2026): IBKR's lines are. Their hands
  are buy days.
- IBKR live data (checked 24 Nov 2026, `ibkr_probe.js live`): none for the API on this login - NYSE 10089
  "requires additional subscription for API", LSE 354 "not subscribed". Streaming a stock from IBKR would be
  delayed; it would take a market data subscription in IBKR's Client Portal.
- Yahoo's data can lack a split another listing of the same company has (DEC: none on New York, DEC.L has the
  1/20 of 5 Dec 2023) and list a dividend twice (DEC Aug 2024, Feb 2025): `splits.js` and `merge_dividends`.
  The cache keeps the source's own numbers; adjustments are made as bars / dividends are read.
- RNS: the London Stock Exchange's own data service blocks automated requests; Investegate is read instead
  (a website - politely: 3 pages the first time, then 1 page per 6 h per ticker). Declarations are worded
  differently by each company (DEC states no ex-date): what can't be read stays empty, never guessed.
- Claude (rns_reader.js) is OPTIONAL: with no key it is off and everything else works (the News list still
  shows the announcements, unread). With a key it uses the user's own Anthropic API key and money: only the watched tickers (holdings
  unless unticked, plus ticked ones), routine headlines never sent; the model is claude-opus-5-5 (the user's
  choice to change). No test ever calls Claude (`create` refuses under node --test).
  What it costs is logged per call in `claude_spend` (Settings' "this month" sums it): a re-read adds, never
  replaces. One announcement is never sent twice at once (`read_announcement` shares the read in flight).
- Yahoo can say "too many requests" (429): `sources/http.js` then leaves it alone 5 min doubling to an hour
  (the top bar shows it). A caller must treat a 429 as "try again later", never as "Yahoo has none".
- Prices are asked for every 30 s only while a symbol's market is open (`market_hours.js`); a new exchange
  needs adding to `EXCHANGE_MARKET` (not listed = asked every round, as before).
- Writing notes from a shell: never put backticks inside a double-quoted `node -e "..."` - bash runs them as
  commands (it did once, 24 Nov 2026; harmlessly). Use a quoted heredoc (`<<'EOF'`) or the Edit tool.
