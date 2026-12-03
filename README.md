# Nifty Vibes

A live Indian stock market dashboard: Nifty 50, Sensex and other indices, sector moves,
market breadth, top gainers and losers, latest market news, and **top 10 buy / top 10 sell
signals** with the reasoning behind each pick.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/rajeev1330/dalal-street-live)

> Not financial advice. Not affiliated with NSE, BSE or NSE Indices Ltd. Signals are mechanical rules on price and volume only.

## Run it

Needs [Node.js](https://nodejs.org) 18 or newer. No packages to install and no API key.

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
- `lib/universe.js` lists the stocks and indices. Add any NSE stock as `SYMBOL` (Yahoo uses `SYMBOL.NS`).

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | Web port |
| `REFRESH_SECONDS` | 120 | Price refresh while the market is open |

## Tests

```
npm test
```

## Going further

Yahoo's free feed is unofficial and can rate-limit or change without notice. For a production
site, swap `lib/yahoo.js` for a licensed feed (for example a broker API such as Zerodha Kite
Connect, Upstox or Angel One SmartAPI) and host the server on any Node host.
