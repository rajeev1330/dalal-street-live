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
const SITE_URL = (process.env.SITE_URL || 'https://niftyvibes.onrender.com').replace(/\/$/, '');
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

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.webmanifest': 'application/manifest+json' };

const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = v => Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Fill the page with today's real numbers so search engines (and slow phones) see content without running JavaScript.
export function renderIndex(html, snap) {
  if (!snap) return html;
  const n = snap.indices.find(i => i.key === 'nifty' && !i.error);
  if (n) {
    const h = `Nifty 50 ${n.changePct >= 0 ? 'up' : 'down'} ${Math.abs(n.changePct).toFixed(2)}% at ${inr(n.price)} today`;
    html = html.replace(/<!--SSR_HEADLINE-->[\s\S]*?<!--\/SSR_HEADLINE-->/, escHtml(h));
  }
  const li = (r, kind) => `<li><b>${escHtml(r.name)}</b> (${escHtml(r.sym)}): ₹${inr(r.price)}, score ${r.signal.score > 0 ? '+' : ''}${r.signal.score}. ${escHtml(r.signal.reasons[0]?.text || '')}</li>`;
  const picks = `<h3>Top 10 buy signals today</h3><ol>${snap.buys.map(r => li(r)).join('')}</ol><h3>Top 10 sell signals today</h3><ol>${snap.sells.map(r => li(r)).join('')}</ol>`;
  return html.replace(/<!--SSR_PICKS-->[\s\S]*?<!--\/SSR_PICKS-->/, picks);
}

const sitemap = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE_URL}/</loc><lastmod>${new Date().toISOString().slice(0, 10)}</lastmod><changefreq>hourly</changefreq><priority>1.0</priority></url>
</urlset>
`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  // Send visitors of any other onrender.com address (e.g. the old one) to the main address, so Google indexes one site.
  const host = (req.headers.host || '').toLowerCase();
  if (host.endsWith('.onrender.com') && !SITE_URL.endsWith('//' + host)) {
    res.writeHead(301, { Location: SITE_URL + url.pathname + url.search }); return res.end();
  }
  const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/api/snapshot') {
    if (!state.snapshot) return json(503, { error: state.lastError || 'Loading market data, try again in a few seconds' });
    return json(200, { ...state.snapshot, status: marketStatus(), news: state.news, error: state.lastError });
  }
  if (url.pathname === '/api/health') return json(200, { ok: !!state.snapshot, updated: state.snapshot?.updated, error: state.lastError });
  if (url.pathname === '/sitemap.xml') { res.writeHead(200, { 'Content-Type': TYPES['.xml'] }); return res.end(sitemap()); }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    try {
      const html = renderIndex(await readFile(join(PUBLIC, 'index.html'), 'utf8'), state.snapshot);
      res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' });
      return res.end(html);
    } catch { res.writeHead(500); return res.end('Server error'); }
  }
  const file = normalize(join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(file);
    const ext = extname(file);
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': ['.png', '.ico'].includes(ext) ? 'public, max-age=604800' : 'public, max-age=300' });
    res.end(body);
  } catch { res.writeHead(404); res.end('Not found'); }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => console.log(`Market dashboard on http://localhost:${PORT}`));
  loop(refreshPrices, () => (marketStatus().open ? OPEN_REFRESH_MS : CLOSED_REFRESH_MS));
  loop(refreshNews, () => NEWS_REFRESH_MS);
}
