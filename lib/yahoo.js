// Minimal Yahoo Finance chart client. No API key needed.
const HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';

export async function fetchChart(symbol, range = '1y', interval = '1d') {
  let lastErr;
  for (const host of HOSTS) {
    const url = `${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}&includePrePost=false`;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const r = json?.chart?.result?.[0];
      if (!r) throw new Error(json?.chart?.error?.description || 'no data');
      return parseChart(r);
    } catch (e) { lastErr = e; }
  }
  throw new Error(`${symbol}: ${lastErr?.message}`);
}

export function parseChart(r) {
  const q = r.indicators?.quote?.[0] || {};
  const ts = r.timestamp || [];
  const bars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  ts.forEach((t, i) => {
    if (q.close?.[i] == null) return; // skip holidays / empty bars
    bars.time.push(t * 1000);
    bars.open.push(q.open[i]); bars.high.push(q.high[i]); bars.low.push(q.low[i]);
    bars.close.push(q.close[i]); bars.volume.push(q.volume?.[i] || 0);
  });
  const m = r.meta || {};
  const price = m.regularMarketPrice ?? bars.close.at(-1);
  // Keep the last bar in line with the live price during market hours.
  if (bars.close.length && m.regularMarketPrice != null) bars.close[bars.close.length - 1] = m.regularMarketPrice;
  const prev = bars.close.length > 1 ? bars.close.at(-2) : m.chartPreviousClose;
  return {
    price, prevClose: prev, change: price - prev, changePct: prev ? (price / prev - 1) * 100 : 0,
    time: (m.regularMarketTime || 0) * 1000, currency: m.currency, bars,
  };
}

// Run async jobs with a small concurrency limit so we stay polite to Yahoo.
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try { out[idx] = await fn(items[idx], idx); } catch (e) { out[idx] = { error: e.message }; }
    }
  }));
  return out;
}
