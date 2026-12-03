// Company-specific evidence: news headlines and NSE filings, each tagged with how
// solid it is (official filing, media report, or speculation). No API keys needed.
import { parseRss } from './news.js';
import { UA } from './yahoo.js';

// Words that mark a headline as unconfirmed. Checked as whole words, case-insensitive.
const HEDGES = ['may', 'might', 'could', 'likely', 'reportedly', 'sources', 'source', 'buzz', 'rumour', 'rumours', 'rumor', 'talks', 'mulls', 'eyes',
  'considering', 'plans', 'plan to', 'set to', 'expected to', 'speculation', 'in talks', 'said to', 'tipped', 'chatter', 'report says', 'unconfirmed', 'brokerage'];
const HEDGE_RE = new RegExp(`\\b(${HEDGES.map(h => h.replace(/ /g, '\\s+')).join('|')})\\b|\\?`, 'i');

export function classifyHeadline(title) {
  if (HEDGE_RE.test(title)) return 'speculation';
  return 'reported';
}

// Strip " - Publisher" that Google News appends to every title.
const cleanTitle = t => t.replace(/\s+-\s+[^-]{2,40}$/, '').trim();

const cache = new Map();
async function cached(key, ms, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ms) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

async function googleNews(name) {
  const q = encodeURIComponent(`"${name.replace(/\s*\(.*\)/, '')}" when:3d`);
  const res = await fetch(`https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Google News HTTP ${res.status}`);
  return parseRss(await res.text(), 'Google News').map(n => {
    const m = n.title.match(/\s+-\s+([^-]{2,40})$/);
    return { ...n, title: cleanTitle(n.title), source: m ? m[1].trim() : 'News' };
  });
}

async function yahooNews(yahoo) {
  const res = await fetch(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(yahoo)}&quotesCount=0&newsCount=8`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Yahoo news HTTP ${res.status}`);
  const j = await res.json();
  return (j.news || []).map(n => ({ title: n.title, link: n.link, source: n.publisher || 'Yahoo Finance', time: (n.providerPublishTime || 0) * 1000, summary: '' }));
}

// --- NSE corporate announcements (official filings). NSE often blocks cloud servers, so this is best effort.
let nseCookie = null, nseDownUntil = 0;
async function nseFetch(path) {
  // When NSE blocks us, stop asking for 30 minutes so pages stay fast.
  if (Date.now() < nseDownUntil) throw new Error('NSE unavailable');
  try { return await nseFetchOnce(path); } catch (e) { nseDownUntil = Date.now() + 30 * 60e3; throw e; }
}
async function nseFetchOnce(path) {
  const headers = { 'User-Agent': UA, Accept: 'application/json,text/html', 'Accept-Language': 'en-IN,en;q=0.9', Referer: 'https://www.nseindia.com/' };
  if (!nseCookie || Date.now() - nseCookie.t > 30 * 60e3) {
    const home = await fetch('https://www.nseindia.com/', { headers, signal: AbortSignal.timeout(6000) });
    nseCookie = { t: Date.now(), v: (home.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).join('; ') };
  }
  const res = await fetch('https://www.nseindia.com' + path, { headers: { ...headers, cookie: nseCookie.v }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) { nseCookie = null; throw new Error(`NSE HTTP ${res.status}`); }
  return res.json();
}

export function parseNseAnnouncements(rows) {
  return (Array.isArray(rows) ? rows : []).slice(0, 8).map(a => ({
    title: [a.desc, a.attchmntText].filter(Boolean).join(': ').slice(0, 260),
    link: a.attchmntFile || '', time: Date.parse(a.an_dt || a.sort_date || '') || 0, source: 'NSE filing', kind: 'filing',
  })).filter(a => a.title);
}

async function nseAnnouncements(sym) {
  return parseNseAnnouncements(await nseFetch(`/api/corporate-announcements?index=equities&symbol=${encodeURIComponent(sym)}`));
}

export function mentionsCompany(text, stock) {
  const base = stock.name.replace(/\s*\(.*\)/, '').replace(/\b(Ltd|Limited|Industries|Enterprises|Bank)\b/gi, '').trim();
  const words = [stock.sym, base, ...(stock.name.match(/\(([^)]+)\)/)?.slice(1) || [])].filter(w => w && w.length >= 3);
  return words.some(w => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&')}\\b`, 'i').test(text));
}

/** All evidence for one stock, newest first, with a `kind` of filing | reported | speculation. */
export async function companyEvidence(stock, marketNews = []) {
  return cached(stock.sym, 15 * 60e3, async () => {
    const [g, y, f] = await Promise.allSettled([googleNews(stock.name), yahooNews(stock.yahoo), nseAnnouncements(stock.sym)]);
    const fromFeeds = marketNews.filter(n => mentionsCompany(n.title + ' ' + (n.summary || ''), stock));
    const news = [...(g.value || []), ...(y.value || []), ...fromFeeds]
      .filter(n => Date.now() - n.time < 5 * 86400e3 || !n.time)
      .map(n => ({ ...n, kind: classifyHeadline(n.title) }));
    const seen = new Set();
    const dedup = news.sort((a, b) => b.time - a.time).filter(n => { const k = n.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 50); if (seen.has(k)) return false; seen.add(k); return true; });
    return {
      filings: f.value || [], news: dedup.slice(0, 10),
      sources: { googleNews: g.status === 'fulfilled', yahoo: y.status === 'fulfilled', nse: f.status === 'fulfilled' },
    };
  });
}
