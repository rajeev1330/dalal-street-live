// Transparent rule-based scoring. Every point a stock gets comes with a
// plain-English reason, so the website can show exactly why it was picked.
import { sma, rsi, macd, atr, last } from './indicators.js';

const pct = (a, b) => (a / b - 1) * 100;
const r2 = v => Math.round(v * 100) / 100;

/**
 * @param {{close:number[],high:number[],low:number[],volume:number[]}} h daily bars, oldest first
 * @param {number|null} benchReturn20 Nifty 50 20-day return in %, for relative strength
 */
export function scoreStock(h, benchReturn20 = null) {
  const c = h.close, n = c.length;
  if (n < 60) return null;
  const price = c[n - 1];
  const s20 = last(sma(c, 20)), s50 = last(sma(c, 50)), s200 = n >= 200 ? last(sma(c, 200)) : null;
  const rsiArr = rsi(c, 14), r = last(rsiArr);
  const m = macd(c), hist = m.hist, hNow = hist[n - 1], hPrev = hist[n - 2];
  const a = last(atr(h.high, h.low, c, 14));
  const vols = h.volume.slice(-21, -1).filter(v => v > 0);
  const avgVol = vols.length ? vols.reduce((x, y) => x + y, 0) / vols.length : 0;
  const volRatio = avgVol ? h.volume[n - 1] / avgVol : 1;
  const dayChg = pct(price, c[n - 2]);
  const ret20 = pct(price, c[n - 21]);
  const look = c.slice(-252);
  const hi52 = Math.max(...h.high.slice(-252)), lo52 = Math.min(...h.low.slice(-252));

  const reasons = [];
  let score = 0;
  const add = (pts, text) => { score += pts; reasons.push({ pts, text }); };

  // Trend (weight 2 each for the big picture)
  if (s200 != null) {
    if (price > s200) add(2, `Above its 200-day average (₹${r2(s200)}): long-term uptrend`);
    else add(-2, `Below its 200-day average (₹${r2(s200)}): long-term downtrend`);
  }
  if (s200 != null && s50 > s200) add(1, '50-day average is above the 200-day (golden-cross structure)');
  else if (s200 != null) add(-1, '50-day average is below the 200-day (death-cross structure)');
  if (price > s50) add(1, `Above its 50-day average (₹${r2(s50)})`);
  else add(-1, `Below its 50-day average (₹${r2(s50)})`);
  if (price > s20 && s20 > s50) add(1, 'Short-term trend rising: price > 20-day > 50-day average');
  else if (price < s20 && s20 < s50) add(-1, 'Short-term trend falling: price < 20-day < 50-day average');

  // Momentum
  if (r >= 50 && r <= 70) add(1, `RSI ${r2(r)}: healthy bullish momentum`);
  else if (r > 75) add(-1, `RSI ${r2(r)}: overbought, pullback risk`);
  else if (r < 40 && r >= 25) add(-1, `RSI ${r2(r)}: weak momentum`);
  else if (r < 25) add(1, `RSI ${r2(r)}: deeply oversold, bounce possible`);

  if (hNow != null && hPrev != null) {
    if (hNow > 0 && hPrev <= 0) add(2, 'MACD just crossed above its signal line (fresh buy signal)');
    else if (hNow < 0 && hPrev >= 0) add(-2, 'MACD just crossed below its signal line (fresh sell signal)');
    else if (hNow > 0) add(1, 'MACD above its signal line');
    else if (hNow < 0) add(-1, 'MACD below its signal line');
  }

  // Relative strength vs Nifty over 20 sessions
  if (benchReturn20 != null) {
    const rel = ret20 - benchReturn20;
    if (rel > 3) add(1, `Beat the Nifty by ${r2(rel)} pts over the last month`);
    else if (rel < -3) add(-1, `Lagged the Nifty by ${r2(-rel)} pts over the last month`);
  }

  // Volume confirmation
  if (volRatio >= 1.5 && dayChg > 0.5) add(1, `Rose ${r2(dayChg)}% on ${r2(volRatio)}x normal volume (buyers in control)`);
  else if (volRatio >= 1.5 && dayChg < -0.5) add(-1, `Fell ${r2(-dayChg)}% on ${r2(volRatio)}x normal volume (sellers in control)`);

  // 52-week range position
  if (price >= hi52 * 0.97) add(1, `Within 3% of its 52-week high (₹${r2(hi52)}): breakout zone`);
  else if (price <= lo52 * 1.05) add(-1, `Within 5% of its 52-week low (₹${r2(lo52)})`);

  // Risk levels from volatility: stop 2 ATR away, target 2x the risk
  const risk = a ? 2 * a : price * 0.05;
  const buyLevels = { stop: r2(price - risk), target: r2(price + 2 * risk) };
  const sellLevels = { stop: r2(price + risk), target: r2(price - 2 * risk) };

  reasons.sort((x, y) => Math.abs(y.pts) - Math.abs(x.pts));
  return {
    price: r2(price), dayChg: r2(dayChg), ret20: r2(ret20), rsi: r2(r), volRatio: r2(volRatio),
    sma50: r2(s50), sma200: s200 == null ? null : r2(s200), hi52: r2(hi52), lo52: r2(lo52),
    atr: a ? r2(a) : null, score, reasons, buyLevels, sellLevels, closes: look.slice(-60).map(r2),
  };
}

export function rankPicks(scored, count = 10) {
  const valid = scored.filter(s => s && s.signal);
  const buys = valid.filter(s => s.signal.score > 0)
    .sort((a, b) => b.signal.score - a.signal.score || b.signal.ret20 - a.signal.ret20).slice(0, count);
  const sells = valid.filter(s => s.signal.score < 0)
    .sort((a, b) => a.signal.score - b.signal.score || a.signal.ret20 - b.signal.ret20).slice(0, count);
  return { buys, sells };
}
