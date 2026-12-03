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
import { getFundamentals, cachedFundamentals, fundamentalsStatus, fxRates } from './lib/fundamentals.js';
import { companyEvidence } from './lib/stocknews.js';
import { refreshDelivery, deliveryFor, deliveryState } from './lib/delivery.js';
import { explainMove, battle, radar, portfolioRisk, analystScorecard, openExpectations, signalTrackRecord, SECTOR_INDEX } from './lib/insights.js';
import { askTutor, readReport, aiConfigured, offlineTutor } from './lib/ai.js';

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

const state = { snapshot: null, news: [], updating: false, lastError: null, bars: {}, niftyBars: null, sectorCloses: [] };

async function refreshPrices() {
  if (state.updating) return;
  state.updating = true;
  const t0 = Date.now();
  try {
    const [idx, sec, mac, stocks] = await Promise.all([
      pool(INDICES, 4, i => fetchChart(i.yahoo)),
      pool(SECTORS, 4, s => fetchChart(s.yahoo, '6mo')),
      pool(MACRO, 3, m => fetchChart(m.yahoo, '5d')),
      pool(STOCKS, 6, s => fetchChart(s.yahoo)),
    ]);
    const lite = (d, meta) => d && !d.error ? { ...meta, price: d.price, change: d.change, changePct: d.changePct, time: d.time } : { ...meta, error: d?.error };
    const nifty = idx[0] && !idx[0].error ? idx[0] : null;
    const nc = nifty?.bars.close || [];
    const bench20 = nc.length > 21 ? (nc.at(-1) / nc.at(-21) - 1) * 100 : null;

    if (nifty) state.niftyBars = nifty.bars;
    STOCKS.forEach((s, i) => { if (stocks[i] && !stocks[i].error) state.bars[s.sym] = stocks[i].bars; });
    state.sectorCloses = SECTORS.map((m, i) => sec[i] && !sec[i].error ? { name: m.name, closes: sec[i].bars.close, changePct: sec[i].changePct } : null).filter(Boolean);

    const rows = STOCKS.map((s, i) => {
      const d = stocks[i];
      if (!d || d.error) { if (d?.error) console.warn(`skip ${d.error}`); return null; }
      return { ...lite(d, s), volume: d.bars.volume.at(-1), signal: scoreStock(d.bars, bench20) };
    }).filter(Boolean);

    const usd = mac[MACRO.findIndex(m => m.yahoo === 'INR=X')];
    if (usd && !usd.error && usd.price > 50) fxRates.USD = usd.price;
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

// Fundamentals change quarterly: load them slowly in the background, two stocks at a time.
async function refreshFundamentals() {
  const price = sym => state.snapshot?.stocks.find(r => r.sym === sym)?.price;
  await pool(STOCKS, 2, s => getFundamentals(s, price(s.sym)));
  console.log(`fundamentals: ${STOCKS.filter(s => cachedFundamentals(s.sym)).length}/${STOCKS.length} loaded; quoteSummary ${fundamentalsStatus.crumb}`);
}
const allFundamentals = () => Object.fromEntries(STOCKS.map(s => [s.sym, cachedFundamentals(s.sym)]).filter(([, f]) => f));

// Simple per-visitor limits so the paid AI features can't run up a bill.
const hits = new Map();
function limited(req, key, max, windowMs) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const k = key + ip, now = Date.now(), list = (hits.get(k) || []).filter(t => now - t < windowMs);
  if (list.length >= max) return true;
  list.push(now); hits.set(k, list);
  if (hits.size > 5000) hits.clear();
  return false;
}
const daily = { day: '', count: 0 };
function overDailyCap(cost = 1) {
  const d = new Date().toISOString().slice(0, 10);
  if (daily.day !== d) Object.assign(daily, { day: d, count: 0 });
  if (daily.count + cost > (+process.env.AI_DAILY_LIMIT || 300)) return true;
  daily.count += cost; return false;
}

async function readBody(req, maxBytes) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > maxBytes) throw Object.assign(new Error('Upload too large'), { code: 413 }); chunks.push(c); }
  return Buffer.concat(chunks);
}
const findStock = sym => state.snapshot?.stocks.find(r => r.sym === String(sym || '').toUpperCase());

async function stockContext(row) {
  const meta = STOCKS.find(s => s.sym === row.sym);
  let f = cachedFundamentals(row.sym);
  if (!f) { try { f = await getFundamentals(meta, row.price); } catch (e) { f = null; } }
  return { meta, f };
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

async function api(req, url, json) {
  const p = url.pathname, q = url.searchParams;
  if (!state.snapshot) return json(503, { error: 'Loading market data, try again in a few seconds' });
  const snap = state.snapshot;

  if (p === '/api/features') return json(200, { ai: aiConfigured(),
    stocks: snap.stocks.map(r => ({ sym: r.sym, name: r.name, sector: r.sector })).sort((x, y) => x.name.localeCompare(y.name)),
    movers: [...snap.gainers.slice(0, 3), ...snap.losers.slice(0, 3)].map(r => ({ sym: r.sym, name: r.name, changePct: r.changePct })) });

  let m;
  if ((m = p.match(/^\/api\/why\/([A-Z0-9&-]+)$/i))) {
    const row = findStock(decodeURIComponent(m[1]));
    if (!row) return json(404, { error: 'Unknown stock' });
    const { meta, f } = await stockContext(row);
    const nifty = snap.indices.find(i => i.key === 'nifty' && !i.error);
    const secName = SECTOR_INDEX[row.sector];
    const sector = secName ? snap.sectors.find(s => s.name === secName) || null : null;
    const evidence = await companyEvidence(meta, state.news).catch(() => ({ news: [], filings: [], sources: {} }));
    return json(200, explainMove({ stock: row, peers: snap.stocks.filter(r => r.sector === row.sector), sector, nifty, evidence,
      delivery: deliveryFor(row.sym), fundamentals: f, marketOpen: marketStatus().open }));
  }

  if ((m = p.match(/^\/api\/stock\/([A-Z0-9&-]+)$/i))) {
    const row = findStock(decodeURIComponent(m[1]));
    if (!row) return json(404, { error: 'Unknown stock' });
    const { f } = await stockContext(row);
    return json(200, { stock: row, fundamentals: f, expectations: openExpectations(f) });
  }

  if (p === '/api/battle') {
    const a = findStock(q.get('a')), b = findStock(q.get('b'));
    if (!a || !b || a.sym === b.sym) return json(400, { error: 'Pick two different Nifty 50 stocks' });
    const [ca, cb] = await Promise.all([stockContext(a), stockContext(b)]);
    const side = (r, c) => ({ ...r, f: c.f, closes: state.bars[r.sym]?.close || [] });
    return json(200, { ...battle(side(a, ca), side(b, cb)), fa: ca.f, fb: cb.f });
  }

  if (p === '/api/radar') {
    return json(200, radar({ rows: snap.stocks, bars: state.bars, sectors: state.sectorCloses, niftyCloses: state.niftyBars?.close || [],
      fundamentals: allFundamentals(), delivery: deliveryFor }));
  }

  if (p === '/api/reality') {
    return json(200, { analysts: analystScorecard(snap.stocks, allFundamentals()), signals: signalTrackRecord(STOCKS, state.bars, state.niftyBars, 20) });
  }

  if (p === '/api/portfolio' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req, 64 * 1024)).toString() || '{}');
    const holdings = (Array.isArray(body.holdings) ? body.holdings : []).slice(0, 60)
      .map(h => ({ sym: String(h.sym || '').toUpperCase(), qty: +h.qty || 0, avgPrice: +h.avgPrice || 0 }));
    return json(200, portfolioRisk(holdings, { rows: snap.stocks, bars: state.bars, fundamentals: allFundamentals(), nifty: state.niftyBars }));
  }

  if (p === '/api/ask' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req, 16 * 1024)).toString() || '{}');
    const question = String(body.question || '').trim().slice(0, 600);
    if (!question) return json(400, { error: 'Type a question' });
    const row = body.sym ? findStock(body.sym) : null;
    let context = { market: { nifty: snap.indices.find(i => i.key === 'nifty'), date: new Date().toISOString().slice(0, 10) } };
    if (row) {
      const { f } = await stockContext(row);
      const { closes, ...signal } = row.signal || {};
      context = { ...context, stock: { sym: row.sym, name: row.name, sector: row.sector, price: row.price, changePctToday: row.changePct }, technicals: signal, fundamentals: f, analystExpectations: openExpectations(f) };
    }
    const ai = aiConfigured() && !limited(req, 'ask', 20, 3600e3) && !overDailyCap(1);
    let out;
    try { out = ai ? await askTutor({ question, context }) : offlineTutor(question, context); }
    catch (e) { console.warn('tutor AI failed:', e.message); out = { ...offlineTutor(question, context), note: 'The AI tutor is unavailable right now, so this is a basic answer.' }; }
    if (aiConfigured() && !ai) out.note = 'The AI tutor is busy (hourly or daily limit reached), so this is a basic answer.';
    return json(200, out);
  }

  if (p === '/api/report' && req.method === 'POST') {
    if (!aiConfigured()) return json(200, { ai: false, error: 'The AI report reader needs a Claude API key on the server. The site owner can add ANTHROPIC_API_KEY in Render.' });
    if (limited(req, 'report', 4, 24 * 3600e3) || overDailyCap(10)) return json(429, { error: 'Report reading limit reached for today. Please try again tomorrow.' });
    const body = JSON.parse((await readBody(req, 45 * 1024 * 1024)).toString() || '{}');
    const files = (Array.isArray(body.files) ? body.files : []).slice(0, 2).filter(f => typeof f.data === 'string' && f.data.length > 100)
      .map(f => ({ name: String(f.name || 'document.pdf').slice(0, 120), data: f.data.replace(/^data:[^,]*,/, '') }));
    if (!files.length) return json(400, { error: 'Upload a PDF' });
    if (files.some(f => !Buffer.from(f.data.slice(0, 12), 'base64').toString('latin1').startsWith('%PDF'))) return json(400, { error: 'Only PDF files are supported' });
    try { return json(200, await readReport(files)); }
    catch (e) {
      console.warn('report AI failed:', e.status, e.message);
      const why = e.status === 401 ? 'the server\'s Claude API key was rejected' : e.status === 413 || e.status === 400 ? 'the file is too large or too long (try a shorter PDF, such as an earnings call transcript)' : e.status === 429 || e.status === 529 ? 'the AI is busy, please try again in a minute' : 'an unexpected error';
      return json(502, { error: `The AI could not read this document: ${why}.` });
    }
  }

  return json(404, { error: 'Not found' });
}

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
  if (url.pathname === '/api/health') return json(200, { ok: !!state.snapshot, updated: state.snapshot?.updated, error: state.lastError,
    fundamentals: { loaded: Object.keys(allFundamentals()).length, quoteSummary: fundamentalsStatus.crumb, lastError: fundamentalsStatus.lastError },
    delivery: { days: deliveryState.days.length, error: deliveryState.error }, ai: aiConfigured() });
  if (url.pathname.startsWith('/api/') && url.pathname !== '/api/snapshot') {
    try { return await api(req, url, json); }
    catch (e) { console.error(url.pathname, e); return json(e.code === 413 ? 413 : 500, { error: e.code === 413 ? e.message : 'Something went wrong: ' + e.message }); }
  }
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
  setTimeout(() => loop(refreshFundamentals, () => 12 * 3600e3), 20000); // after the first price load
  loop(refreshDelivery, () => 3 * 3600e3);
}
