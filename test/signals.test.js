import test from 'node:test';
import assert from 'node:assert/strict';
import { sma, ema, rsi, macd, atr } from '../lib/indicators.js';
import { scoreStock, rankPicks } from '../lib/signals.js';
import { parseRss } from '../lib/news.js';
import { parseChart } from '../lib/yahoo.js';
import { marketStatus } from '../server.js';

const series = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const bars = close => ({ close, high: close.map(c => c * 1.01), low: close.map(c => c * 0.99), volume: close.map(() => 1e6) });

test('sma and ema', () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  const e = ema([1, 2, 3, 4, 5], 3);
  assert.equal(e[2], 2); assert.equal(e[3], 3); assert.equal(e[4], 4);
});

test('rsi is 100 on a steady rise and 0 on a steady fall', () => {
  assert.equal(rsi(series(30, i => 100 + i)).at(-1), 100);
  assert.equal(rsi(series(30, i => 100 - i)).at(-1), 0);
});

test('macd histogram positive in an accelerating uptrend', () => {
  assert.ok(macd(series(80, i => 100 + i * i * 0.05)).hist.at(-1) > 0);
});

test('atr matches constant range', () => {
  const c = series(30, () => 100);
  assert.equal(atr(c.map(x => x + 1), c.map(x => x - 1), c).at(-1), 2);
});

test('uptrend scores positive, downtrend negative, with reasons', () => {
  const up = scoreStock(bars(series(260, i => 100 + i * 0.5 + Math.sin(i) * 2)), 0);
  const down = scoreStock(bars(series(260, i => 300 - i * 0.6 + Math.sin(i) * 2)), 0);
  assert.ok(up.score > 0, `up score ${up.score}`);
  assert.ok(down.score < 0, `down score ${down.score}`);
  assert.ok(up.reasons.length >= 3);
  assert.ok(up.buyLevels.stop < up.price && up.buyLevels.target > up.price);
  assert.ok(down.sellLevels.stop > down.price && down.sellLevels.target < down.price);
  assert.equal(up.score, up.reasons.reduce((a, r) => a + r.pts, 0));
});

test('too little history returns null', () => {
  assert.equal(scoreStock(bars(series(30, i => 100 + i))), null);
});

test('rankPicks splits by sign and caps at 10', () => {
  const rows = series(30, i => ({ sym: 'S' + i, signal: { score: i - 15, ret20: 0 } }));
  const { buys, sells } = rankPicks(rows, 10);
  assert.equal(buys.length, 10); assert.equal(sells.length, 10);
  assert.equal(buys[0].signal.score, 14); assert.equal(sells[0].signal.score, -15);
  assert.ok(buys.every(b => b.signal.score > 0) && sells.every(s => s.signal.score < 0));
});

test('parseChart uses live price and drops empty bars', () => {
  const d = parseChart({ meta: { regularMarketPrice: 105, regularMarketTime: 1 }, timestamp: [1, 2, 3],
    indicators: { quote: [{ open: [1, null, 3], high: [1, null, 3], low: [1, null, 3], close: [100, null, 104], volume: [5, null, 6] }] } });
  assert.equal(d.bars.close.length, 2); assert.equal(d.price, 105); assert.equal(d.prevClose, 100); assert.ok(Math.abs(d.changePct - 5) < 1e-9);
});

test('parseRss reads CDATA titles and rejects non-http links', () => {
  const xml = '<rss><channel><item><title><![CDATA[Nifty & Sensex rise]]></title><link>https://x.in/a</link><pubDate>Tue, 01 Dec 2026 10:00:00 +0530</pubDate></item><item><title>Bad</title><link>javascript:alert(1)</link></item></channel></rss>';
  const n = parseRss(xml, 'T');
  assert.equal(n[0].title, 'Nifty & Sensex rise'); assert.equal(n[0].link, 'https://x.in/a'); assert.equal(n[1].link, '');
});

test('market hours in IST', () => {
  assert.equal(marketStatus(new Date('2026-12-03T05:00:00Z')).open, true);   // Thu 10:30 IST
  assert.equal(marketStatus(new Date('2026-12-03T10:30:00Z')).open, false);  // Thu 16:00 IST
  assert.equal(marketStatus(new Date('2026-12-05T05:00:00Z')).open, false);  // Saturday
});

test('renderIndex puts real numbers and picks into the HTML, escaped', async () => {
  const { renderIndex } = await import('../server.js');
  const html = '<h1><!--SSR_HEADLINE-->x<!--/SSR_HEADLINE--></h1><div><!--SSR_PICKS-->y<!--/SSR_PICKS--></div>';
  const pick = { name: 'A<b>', sym: 'A', price: 10, signal: { score: 5, reasons: [{ text: 'up' }] } };
  const out = renderIndex(html, { indices: [{ key: 'nifty', price: 25575.55, changePct: -0.37 }], buys: [pick], sells: [] });
  assert.match(out, /Nifty 50 down 0\.37% at 25,575\.55 today/);
  assert.match(out, /A&lt;b&gt;/);
  assert.equal(renderIndex(html, null), html);
});
