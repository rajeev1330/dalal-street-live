# Nifty Vibes

A live Indian stock market dashboard: Nifty 50, Sensex and other indices, sector moves,
market breadth, top gainers and losers, latest market news, and **top 10 buy / top 10 sell
signals** with the reasoning behind each pick, plus smart tools:

- **Why is it moving?** Price vs sector vs market, volume (pace-adjusted during the session), NSE delivery,
  results dates, NSE filings and news, each tagged Confirmed, Media report or Unconfirmed.
- **Opportunity radar:** sectors gaining momentum, stocks with accelerating quarterly results,
  unusual delivery or volume, and stocks near 52-week highs/lows, the 200-day average, results or analyst targets.
- **Stock battle:** two companies compared on revenue and profit growth, cash flow, debt, valuation,
  promoter holding, risk and momentum, with the reason for every round.
- **Portfolio risk check:** concentration, sector weight, overlapping businesses, debt exposure,
  and how the mix behaved on the market's worst days. Holdings stay in the visitor's browser.
- **Prediction vs reality:** analyst EPS estimates vs reported results, and our own signals checked 20 sessions later.
- **AI tutor and annual report reader** (Claude API): answers grounded in the company's real numbers,
  and report analysis with page references for every claim.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/rajeev1330/dalal-street-live)

> Not financial advice. Not affiliated with NSE, BSE or NSE Indices Ltd. Signals are mechanical rules on price and volume only.

## Run it

Needs [Node.js](https://nodejs.org) 18 or newer. Run `npm install` once (only the Claude SDK, for the AI features).

```
cd market-app
npm start
```

Open http://localhost:3000. The first load takes about 10 seconds while it downloads a
year of prices for 50 stocks.

## How it works

- `server.js` pulls daily prices from Yahoo Finance's public chart feed every 2 minutes while
  NSE is open (9:15 AM–3:30 PM IST, Mon–Fri) and every 30 minutes otherwise, plus news from
  Economic Times, Moneycontrol and Livemint RSS every 10 minutes. Yahoo prices can be up to 15 minutes delayed.
- `lib/signals.js` scores each stock from −11 to +11 on trend (50/200-day averages), momentum
  (RSI, MACD), relative strength vs Nifty, volume and 52-week range. Each point carries a
  reason, which the website shows. Stop loss = 2 × ATR(14); target = 2 × the risk.
- `lib/fundamentals.js` loads revenue, profit, debt, cash flow and EPS from Yahoo's fundamentals
  timeseries, and valuation, promoter/insider holding and analyst estimates from Yahoo's quoteSummary.
  `lib/stocknews.js` gets company news (Google News, Yahoo) and NSE filings; `lib/delivery.js` reads
  NSE's daily bhavcopy for delivery %. All are free and best effort: anything missing is shown as n/a.
- `lib/insights.js` holds the logic for the smart tools; `lib/ai.js` the Claude calls.
- `lib/universe.js` lists the stocks and indices. Add any NSE stock as `SYMBOL` (Yahoo uses `SYMBOL.NS`).

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | Web port |
| `REFRESH_SECONDS` | 120 | Price refresh while the market is open |
| `ANTHROPIC_API_KEY` | none | Turns on the AI tutor and report reader. Without it the tutor uses a built-in guide |
| `AI_DAILY_LIMIT` | 300 | Daily cap on AI calls for the whole site (a report counts as 10) |
| `CLAUDE_MODEL` | claude-opus-5-5 | Claude model for the AI features |

Each visitor is also limited to 20 tutor questions an hour and 4 reports a day.

## Tests

```
npm test
```

## Going further

Yahoo's free feed is unofficial and can rate-limit or change without notice. For a production
site, swap `lib/yahoo.js` for a licensed feed (for example a broker API such as Zerodha Kite
Connect, Upstox or Angel One SmartAPI) and host the server on any Node host.
