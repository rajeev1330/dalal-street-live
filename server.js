// Live Indian market dashboard server. Zero dependencies: needs Node 18+.
// Run: node server.js   then open http://localhost:3000
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchChart, pool } from './lib/yahoo.js';
import { fetchNews } from './lib/news.js';
import { scoreStock, rankPicks } from './lib/signals.js';
import { STOCKS, INDICES, SECTORS, MACRO } from './lib/universe.js';

const PORT = +process.env.PORT || 3000;
const OPEN_REFRESH_MS = (+process.env.REFRESH_SECONDS || 120) * 1000; // while NSE is open
const CLOSED_REFRESH_MS = 30 * 60 * 1000;                              // after hours
const NEWS_REFRESH_MS = 10 * 60 * 1000;
const PUBLIC = join(fileURLToPath(new URL('.', import.meta.url)), 'public');

// NSE regular session: Mon–Fri 09:15–15:30 IST (holidays not modelled).
export function marketStatus(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3600e3);
  const day = ist.getUTCDay(), mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const open = day >= 1 && day <= 5 && mins >= 555 && mins < 930;
  return { open, label: open ? 'Market open' : day === 0 || day === 6 ? 'Weekend: market closed' : mins < 555 ? 'Pre-open: market opens 9:15 AM IST' : 'Market closed for the day' };
}

const state = { snapshot: null, news: [], updating: false, lastError: null };

async function refreshPrices() {
  if (state.updating) return;
  state.updating = true;
  const t0 = Date.now();
  try {
    const [idx, sec, mac, stocks] = await Promise.all([
      pool(INDICES, 4, i => fetchChart(i.yahoo)),
      pool(SECTORS, 4, s => fetchChart(s.yahoo, '5d')),
      pool(MACRO, 3, m => fetchChart(m.yahoo, '5d')),
      pool(STOCKS, 6, s => fetchChart(s.yahoo)),
    ]);
    const lite = (d, meta) => d && !d.error ? { ...meta, price: d.price, change: d.change, changePct: d.changePct, time: d.time } : { ...meta, error: d?.error };
    const nifty = idx[0] && !idx[0].error ? idx[0] : null;
    const nc = nifty?.bars.close || [];
    const bench20 = nc.length > 21 ? (nc.at(-1) / nc.at(-21) - 1) * 100 : null;

    const rows = STOCKS.map((s, i) => {
      const d = stocks[i];
      if (!d || d.error) { if (d?.error) console.warn(`skip ${d.error}`); return null; }
      return { ...lite(d, s), volume: d.bars.volume.at(-1), signal: scoreStock(d.bars, bench20) };
    }).filter(Boolean);

    const adv = rows.filter(r => r.changePct > 0).length, dec = rows.filter(r => r.changePct < 0).length;
    const byChg = [...rows].sort((a, b) => b.changePct - a.changePct);
    const { buys, sells } = rankPicks(rows, 10);

    state.snapshot = {
      updated: Date.now(), tookMs: Date.now() - t0, status: marketStatus(),
      indices: INDICES.map((m, i) => ({ ...lite(idx[i], m), closes: idx[i]?.bars?.close?.slice(-120) })),
      sectors: SECTORS.map((m, i) => lite(sec[i], m)).filter(s => !s.error).sort((a, b) => a.changePct - b.changePct),
      macro: MACRO.map((m, i) => lite(mac[i], m)).filter(s => !s.error),
      breadth: { adv, dec, total: rows.length },
      gainers: byChg.slice(0, 7), losers: byChg.slice(-7).reverse(),
      buys, sells, stocks: rows, missing: STOCKS.length - rows.length,
    };
    state.lastError = rows.length ? null : 'No stock data came back from Yahoo Finance';
    console.log(`[${new Date().toISOString()}] refreshed ${rows.length}/${STOCKS.length} stocks in ${Date.now() - t0} ms`);
  } catch (e) {
    state.lastError = e.message;
    console.error('refresh failed:', e);
  } finally { state.updating = false; }
}

async function refreshNews() {
  const n = await fetchNews();
  if (n.length) state.news = n;
}

function loop(fn, msFn) { const run = async () => { await fn(); setTimeout(run, msFn()); }; run(); }

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/api/snapshot') {
    if (!state.snapshot) return json(503, { error: state.lastError || 'Loading market data, try again in a few seconds' });
    return json(200, { ...state.snapshot, status: marketStatus(), news: state.news, error: state.lastError });
  }
  if (url.pathname === '/api/health') return json(200, { ok: !!state.snapshot, updated: state.snapshot?.updated, error: state.lastError });
  const file = normalize(join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('Not found'); }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => console.log(`Market dashboard on http://localhost:${PORT}`));
  loop(refreshPrices, () => (marketStatus().open ? OPEN_REFRESH_MS : CLOSED_REFRESH_MS));
  loop(refreshNews, () => NEWS_REFRESH_MS);
}
