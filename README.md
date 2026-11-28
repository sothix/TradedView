# TradedView

A self-hosted, TradingView-style charting app for one person: candle charts, watchlists, drawings, price
alerts (in the app, by e-mail and on Telegram), a dividend yield indicator, company news from London and
financial statements. Prices come from Yahoo Finance, so **it works without any account or API key**.
Interactive Brokers (for bonds and your positions) and Claude (to read and rate company announcements) are
optional extras.

![The chart: Apple on a weekly chart with a trend line, the Big Tech watchlist and Apple's key stats](docs/screenshots/chart.png)

## What needs what

| Feature                                                                                        | Needs                                      |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Charts (5m to monthly), watchlists, drawings, indicators, dividend / earnings markers          | nothing - Yahoo Finance, free              |
| Price alerts in the app (pop-up, sound, browser notification)                                  | nothing                                    |
| Key stats, EPS, dividends and the Financials page (Yahoo's statements)                         | nothing                                    |
| London company announcements (RNS) in the News list                                            | nothing - read from Investegate            |
| Russian shares (Moscow Exchange), US economic series (FRED)                                    | nothing                                    |
| E-mail alerts                                                                                  | a Gmail account and a Google OAuth client  |
| Telegram alerts                                                                                | a Telegram bot (free, from @BotFather)     |
| Claude rating each London announcement, summing up the important ones, reading results figures | an Anthropic API key (you pay per use)     |
| Corporate bonds, your positions (the Holdings list) and their buy lines                        | an Interactive Brokers account, IB Gateway |

Without an Anthropic key, Claude stays off and everything else works: the News list still shows each
announcement, just not rated or summarised.

## Quick start

You need [Node.js](https://nodejs.org) 22 or newer and git.

```sh
git clone https://github.com/sothix/TradedView.git
cd TradedView
npm install
```

Make your settings file from the example. Every line in it is optional.

```sh
cp .env.example .env              # Windows PowerShell: Copy-Item .env.example .env
```

Load the sample data (10 well-known stocks - see below). The import checks each symbol with Yahoo, which takes
a few seconds. Skip this step to start with an empty app.

```sh
npm run import-tradingview
```

Start it:

```sh
npm run dev
```

Open <http://localhost:5190>. The first time, the login page asks you to choose a password (10 characters or
more). It does this only in `npm run dev` and only from the same computer. To skip the login on your own
computer altogether, set `TDV_DEV_NO_LOGIN=1` in `.env`. That setting never works in the built app.

The database is made in `data/` (set `DATA_DIR` to put it elsewhere). It is in `.gitignore`, together with
`.env`, so neither is ever committed.

## The sample data

`import/tradingview/` holds sample data in the shapes TradingView's web app uses:

| File              | What is in it                                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `watchlists.json` | **Big Tech** (AAPL, NVDA, TSLA, MSFT, GOOGL, AMZN and FB, which comes in as META) and **Dividends** (KO, MSFT, AAPL, SHEL, ULVR), with sections; red and green flags |
| `alerts.json`     | 8 alerts, 6 of them on: price crossings, one on a horizontal line, one on a trend line (kept, off)                                                                   |
| `drawings.json`   | trend lines on AAPL and SHEL, a support line on KO, a vertical line on NVDA, and two "hands" (the days you bought)                                                   |
| `starred.json`    | the two lists as circles above the watchlist                                                                                                                         |
| `bonds.json`      | empty - see "Interactive Brokers" below                                                                                                                              |

Running the import again is safe: it puts the sample back as it was and leaves anything you made yourself. London
prices are in pence on TradingView and in pounds here: the import divides London alerts and drawings by 100.
`soths_dividend_yield.pine` is the TradingView Pine script that the dividend yield indicator was ported from.

![Shell in pounds with its trend line, the Dividends watchlist and its latest London announcement](docs/screenshots/london.png)

## Using it

- **Symbols**: click the ticker at the top left, or just start typing on the chart. TradingView-style names
  work (`NASDAQ:AAPL`, `LSE:SHEL`, `NYSE:KO`, `TVC:US10Y`, `RUS:SBER`, `FRED:DGS10`). The **+** beside it
  adds the symbol to the open watchlist.
- **Drawings**: the tools on the left (trend, horizontal and vertical lines; magnet, lock, hide, delete all).
- **Alerts**: the Alert button (Alt+A), or right-click a line > "Add alert on this line". The clock icon on
  the right lists them and their log.
- **Financials**: the link in the key stats.
- **Fix symbols** (Settings): symbols Yahoo couldn't match, and their price sources.

![The alerts list](docs/screenshots/alerts.png)

![The Financials page for Apple](docs/screenshots/financials.png)

## Optional extras

All of these are set on the **Settings** page (the gear icon at the top right). Keys and passwords are kept
in the database, never in a file in the repository, and never sent to a page.

![Settings: Claude is off without a key, IB Gateway switched off](docs/screenshots/settings.png)

### Claude (an Anthropic API key)

Claude reads the London announcements (RNS) of your holdings and of any stock you tick in its News card. It
rates each one, and only the important ones are brought to your attention, with a summary. On the Financials
page, "Read them" has it take the figures out of three years of results announcements.

1. Get an API key at [console.anthropic.com](https://console.anthropic.com). This is an API account, billed
   per use, and separate from a Claude subscription.
2. In Settings > Claude reads announcements, paste the key (`sk-ant-...`), tick **Read announcements with
   Claude**, press Save, then Test. Or put it in `.env` as `ANTHROPIC_API_KEY`.

The card shows what this month has cost. Routine notices (holdings notifications, voting rights, share
buy-backs) are never sent to Claude, and only the announcement's public text is.

### E-mail alerts (Gmail)

1. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), make an OAuth client of
   type "Web application". Add the redirect address that Settings > E-mail shows
   (`<your address>/settings/gmail/callback`), and enable the Gmail API.
2. Paste the client id and secret, press Save client, then **Connect Gmail**. It asks Google only for
   permission to send.
3. Tick "Send e-mail alerts" in Settings > Alerts, and choose which alerts send one.

### Telegram alerts

1. Make a bot with [@BotFather](https://t.me/BotFather) and copy its token.
2. Paste the token in Settings > Telegram, send your bot any message in Telegram, then press **Find chat
   id**.
3. Tick "Send Telegram alerts", Save, and **Send a test**. Nothing is ever sent while Telegram is off.

### Interactive Brokers (IB Gateway)

TradedView only ever reads from IBKR: the code has no way to place an order. It uses IBKR for corporate bonds
(Yahoo has none), for your positions (a Holdings list with a line at each average cost) and for the IBKR-only
symbols.

1. Run IB Gateway (or TWS) with its API turned on. To have it sign in by itself, two-factor included, see
   [IB Gateway signing in by itself](#ib-gateway-signing-in-by-itself-two-factor-included) below.
2. In `.env`, set `IBKR_ENABLED=1`, `IBKR_HOST`, and `IBKR_PORT` (IB Gateway's own defaults are 4001 live and
   4002 paper; TWS uses 7496 and 7497). Set `IBKR_CLIENT_ID` to a number no other program on the same gateway
   uses. Restart the app.
3. To follow bonds, put them in `import/tradingview/bonds.json` and run the import again. The key is the bond's
   TradingView FINRA symbol. `con_id` is IBKR's contract id; use `null` and it is looked up by ISIN once the
   gateway is connected.

```json
{
	"bonds": {
		"FINRA:XYZ1234567": {
			"isin": "US0000000000",
			"cusip": "000000000",
			"name": "Example Corp 5% 2030",
			"con_id": null
		}
	}
}
```

`node scripts/ibkr_probe.js` shows what IBKR sends (read-only, its own client id).

#### IB Gateway signing in by itself, two-factor included

The [heshiming/ibga](https://github.com/heshiming/ibga) Docker image runs IB Gateway with no screen. It types
your username and password, and starts the gateway again after its daily log-off or a crash. IBKR asks for a
second factor when it signs in, which ibga handles one of two ways:

|                                         | At each sign-in                                   | You                              |
| --------------------------------------- | ------------------------------------------------- | -------------------------------- |
| **A. IBKR Mobile (IB Key)**             | your phone gets a notification                    | tap to allow it within 2 minutes |
| **B. An authenticator app code (TOTP)** | ibga makes the 6-digit code itself, from your key | nothing, once it is set up       |

Give the gateway [a second username](#a-second-username-for-the-gateway) of its own if you can. Then it stays
signed in while you use TWS, the Portal or IBKR Mobile, and it can have B as its only second factor.

You need Docker: Docker Desktop on Windows and Mac, or Docker Engine with its compose plugin on Linux.

1. Make a folder for the gateway **outside the TradedView folder**, so its secrets can never be committed, for
   example `~/ib-gateway`.
2. In it, make a `.env` with the gateway's IBKR login (its own username, if you made one). This file is the
   only place it goes. On Linux, `chmod 600 .env`.

   ```ini
   IB_USERNAME=the_gateway_username
   IB_PASSWORD=its_password
   # B only: the authenticator key (see B below)
   # TOTP_KEY=
   ```

3. Next to it, make `docker-compose.yml`:

   ```yaml
   services:
     ib-gateway:
       image: heshiming/ibga
       restart: unless-stopped
       env_file: .env
       environment:
         - TERM=xterm
         - IB_REGION=America
         - IB_TIMEZONE=America/New York
         - IB_LOGINTAB=IB API
         - IB_LOGINTYPE=Live Trading
         - IB_LOGOFF=11:55 PM
         - IB_READONLY=true
         - IB_PREFER_IBKEY=true
       volumes:
         - ./run/program:/home/ibg
         - ./run/settings:/home/ibg_settings
       ports:
         - '127.0.0.1:4003:4000' # the API: TradedView's IBKR_PORT=4003
         - '127.0.0.1:15800:5800' # the gateway's screen, in a browser
   ```

   - The ports are on `127.0.0.1` only. Docker's published ports get around most firewalls, and the gateway's
     screen has no password by default.
   - `IB_READONLY=true` ticks IB Gateway's Read-Only API, so nothing connected to it can place an order.
   - `IB_LOGOFF` is the daily log-off, in the `IB_TIMEZONE` time zone. Write these values exactly as in
     [ibga's settings list](https://heshiming.github.io/ibga/reference/). For a paper account, use
     `IB_LOGINTYPE=Paper Trading`.

4. Run `docker compose up -d` in that folder. The first start downloads IB Gateway into `run/`. Open
   http://127.0.0.1:15800 to watch it sign in.
5. In TradedView's `.env`, set `IBKR_ENABLED=1`, `IBKR_HOST=127.0.0.1` and `IBKR_PORT=4003`, then restart
   TradedView. Settings shows whether the gateway is connected.

##### A second username for the gateway

IBKR allows one signed-in session per username. If the gateway uses your own, signing in to TWS (or another
gateway) with it signs the gateway out. And if you sign in to the Portal with the gateway's username while the
gateway runs, the gateway can't reconnect by itself after IBKR's next server reset. A second username for
yourself, on the same account, avoids both. It sees the same account, so TradedView gets the same positions.

1. Sign in to the Portal with your own username. Open the User menu (the head and shoulders, top right) >
   Settings > **Users & Access Rights**, and select the **+** next to Users.
2. Say the new user is you: a second login for yourself, so IBKR needs no third-party trading authorization.
   Choose its username and password, and give it only the access rights it needs.
   - An individual account's holder can have up to two usernames.
   - A username can't be reused, even one from a user that was deleted.
3. It shows as **Pending** in Users & Access Rights until IBKR has set it up. Select Pending to see anything
   left to do. A Limited Power of Attorney / Trader Authorization form there must be done first.
4. Sign in to the Portal once as the new username. It asks you to confirm your details and e-mail, and to
   change its password. Then set up its second factor: the authenticator app, as in B below.
5. Market data subscriptions are per username, so the new one has none of yours. If TradedView's bond prices
   are missing or delayed with it, subscribe it under Settings > Market Data Subscriptions (look at the fees
   first).
6. Sign out of the Portal, and put the new username and its password in the gateway's `.env`.

You can delete the username later from the same Users & Access Rights page.

**A. IBKR Mobile (IB Key).** Set up IB Key in the IBKR Mobile app. When ibga signs in, your phone gets a
notification. Tap to allow it within 2 minutes, or the gateway goes back to its login screen. If the username has
more than one second-factor method, `IB_PREFER_IBKEY=true` makes ibga pick IB Key. You do this each time the
gateway signs in again, and IBKR asks for a full sign-in at least once a week (its week starts on Monday).

**B. An authenticator app (TOTP): no phone needed.** Whether IBKR offers it depends on your region. A username
with more than one second-factor method is asked which one to use at each sign-in, so give the gateway's
username the authenticator app as its only one.

1. Sign in to the Portal as the gateway's username. If it doesn't ask you to set up the Secure Login System
   straight away, open the User menu > Settings > Security > **Secure Login System**. Select **Complete** in the
   authenticator app's QR code box.
2. IBKR shows a QR code with a line of text under it. That text is the key. Copy it into the gateway's `.env`
   as `TOTP_KEY=...` (remove the `#`, and any spaces in the key).
3. Scan the same QR code with an authenticator app on your phone, so you can sign in as this username yourself.
   IBKR names Microsoft Authenticator, Google Authenticator, Authy and 1Password, among others. The phone and the
   gateway make the same codes from the one key.
4. Type the phone's current 6-digit code into **Mobile Authenticator App Code** and select **Activate**. A code
   lasts 30 seconds, so wait for a fresh one if it is about to change.
5. Sign out of the Portal, and run `docker compose up -d` in the gateway's folder. Watch it sign in at
   http://127.0.0.1:15800.

Each activation makes a new key, and the old one stops working. If you activate again, put the new key in the
`.env` too. If you activated without copying the text, either activate again, or export the key from an app that
allows it, such as [2FAS](https://2fas.com) (ibga's guide shows how).

IBKR's guides: [adding a user](https://www.ibkrguides.com/clientportal/uar/addingauser.htm),
[activating an authenticator app](https://ibkrguides.com/securelogin/sls/activate-mobile-authenticator-app.htm),
[logging in to several applications](https://www.interactivebrokers.com/docs/tws-api/doc/connectivity/logging-into-multiple-applications).

ibga's guide has more on [two-factor](https://heshiming.github.io/ibga/guide/#how-is-two-factor-authentication-interactive-brokers-secure-login-system-sls-handled-in-ibga)
and on [the authenticator app](https://heshiming.github.io/ibga/guide/#how-to-setup-totp-mobile-authenticator-app-automated-login).

**Keep the key safe.** Your password and the TOTP key together sign in to your account from anywhere, so on
that computer your second factor is only as safe as the gateway's `.env`. Keep them there and nowhere else:
never in git, TradedView's `.env` or database, a screenshot or a chat. ibga advises against running it on an
internet-facing server. If the gateway runs on another computer, reach it through an ssh tunnel instead of
opening its ports:

```sh
ssh -L 4003:127.0.0.1:4003 -L 15800:127.0.0.1:15800 you@that-computer
```

If something goes wrong:

- The gateway keeps being signed out: something else is signed in with its username. Give it
  [its own](#a-second-username-for-the-gateway).
- The code is refused: the computer's clock is off (TOTP codes depend on the time), or the key is from an older
  activation.
- An old ibga image can restart in a loop after signing in. Run `docker compose pull`, then
  `docker compose up -d`.

## Running it on a server

```sh
npm ci
npm run build
npm run set-password       # asks twice, shows nothing as you type
node build                 # the built app (adapter-node)
```

Give the service its settings in its environment (for example with systemd's `EnvironmentFile=`): at least
`ORIGIN` (the one address people use, such as `https://tradedview.example.com`; SvelteKit's form-post check
compares against it), `HOST`, `PORT` and `DATA_DIR`.

- **In front of it**: nginx (or similar) with HTTPS. The live price feed `/api/live` is a Server-Sent Events
  stream, so it needs buffering off and a long read timeout:

  ```nginx
  location /api/live {
      proxy_pass http://127.0.0.1:3010;
      proxy_http_version 1.1;
      proxy_set_header Connection '';
      proxy_buffering off;
      proxy_read_timeout 1h;
  }
  location / {
      proxy_pass http://127.0.0.1:3010;
      proxy_set_header Host $host;
      proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
      proxy_set_header X-Forwarded-Proto $scheme;
  }
  ```

  Behind a proxy, adapter-node needs `ADDRESS_HEADER=X-Forwarded-For` (and `XFF_DEPTH=1`). Without them,
  every visitor looks like the proxy to the login's rate limit.

- **As a service**: a systemd unit running `node build` as an unprivileged user, with the folder read-only
  except `DATA_DIR` (`ProtectSystem=strict`, `ReadWritePaths=`, `NoNewPrivileges=yes`, `PrivateTmp=yes`).
- **Backups**: the app keeps safe copies in `DATA_DIR/backups/` (`tradedview-latest.sqlite` every hour, one a
  day for 14 days). Back those up, not the live `tradedview.sqlite` and its `-wal` / `-shm` files.

`better-sqlite3` ships ready-made binaries for Linux, Windows and macOS (x64 and arm64), so no compiler is
needed. `.npmrc` has `ignore-scripts=true` because npm would otherwise try to compile it anyway, and no other
package here needs an install script.

## Development

```sh
npm test         # node --test: no test uses the network, Claude, Gmail or Telegram
npm run check    # svelte-check types
```

SvelteKit 2 with Svelte 5 runes, Tailwind 4, better-sqlite3 (WAL), TradingView's
[Lightweight Charts](https://github.com/tradingview/lightweight-charts) 5 and `@stoqey/ib`. Plain
JavaScript with JSDoc types. [`readme_ai.md`](readme_ai.md) has the project's rules, where things are and the
gotchas found so far. Read it before changing anything (it is also what an AI assistant is pointed at by
`CLAUDE.md`).

## Licence and disclaimer

TradedView is free to use, copy and change under the [MIT licence](LICENSE). It comes **as is, with no warranty
of any kind**, and its author is not liable for anything that comes from using it. The licence has the exact
words.

- Nothing here is investment advice. Prices, financials, news and alerts come from other services and can be
  wrong, late or missing, and an alert can fail to fire or to send. Check anything that matters before you act
  on it.
- You use it at your own risk. You're responsible for your own accounts, API keys and passwords, including
  IB Gateway's login and its TOTP key.
- Not affiliated with TradingView, Yahoo, Interactive Brokers or Anthropic. Yahoo's endpoints are unofficial
  and can change; Investegate is a website and is read politely (a few pages at a time, six-hourly). Use it
  for yourself, within those sites' terms.
- The charts are [TradingView Lightweight Charts™](https://github.com/tradingview/lightweight-charts)
  (Apache-2.0): Copyright (с) 2025 TradingView, Inc. https://www.tradingview.com/. The app credits it at the
  bottom of Settings. The other packages keep their own licences, in `node_modules/*/LICENSE`.
