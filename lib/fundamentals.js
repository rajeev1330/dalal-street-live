// Company fundamentals from Yahoo Finance's free endpoints. No API key needed.
//  - fundamentals-timeseries: revenue, profit, debt, cash flow, EPS by year and quarter (no cookie needed)
//  - quoteSummary: valuation, promoter/insider holding, analyst estimates, results dates (needs a cookie + "crumb")
// Every field can be missing; callers must treat null as "not available" and say so.
import { UA } from './yahoo.js';

const TS_FIELDS = ['TotalRevenue', 'NetIncome', 'DilutedEPS', 'BasicEPS', 'TotalDebt', 'StockholdersEquity', 'OperatingCashFlow',
  'FreeCashFlow', 'CashAndCashEquivalents', 'OrdinarySharesNumber', 'OperatingIncome', 'InterestExpense'];
const camel = s => s[0].toLowerCase() + s.slice(1);

// Turn Yahoo's timeseries JSON into { annual: [...], quarterly: [...] }, oldest first, one object per period.
export function parseTimeseries(json) {
  const out = { annual: {}, quarterly: {} }, cur = {};
  for (const r of json?.timeseries?.result || []) {
    const type = r?.meta?.type?.[0];
    const m = type && type.match(/^(annual|quarterly)(.+)$/);
    if (!m || !Array.isArray(r[type])) continue;
    const [, period, field] = m;
    for (const e of r[type]) {
      const v = e?.reportedValue?.raw;
      if (!e?.asOfDate || v == null || !isFinite(v)) continue;
      if (e.currencyCode) cur[e.currencyCode] = (cur[e.currencyCode] || 0) + 1;
      (out[period][e.asOfDate] ||= { date: e.asOfDate })[camel(field)] = v;
    }
  }
  const list = o => Object.values(o).sort((a, b) => a.date.localeCompare(b.date));
  // Some Indian companies (Infosys, Wipro, ...) file in US dollars on Yahoo.
  const currency = Object.entries(cur).sort((a, b) => b[1] - a[1])[0]?.[0] || 'INR';
  return { annual: list(out.annual), quarterly: list(out.quarterly), currency };
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchTimeseries(symbol) {
  const p1 = Math.floor(Date.now() / 1000) - 6 * 365 * 86400, p2 = Math.floor(Date.now() / 1000) + 86400;
  const types = ['annual', 'quarterly'].flatMap(p => TS_FIELDS.map(f => p + f)).join(',');
  let lastErr;
  for (const host of ['query1', 'query2']) {
    try {
      return parseTimeseries(await getJson(`https://${host}.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}?symbol=${encodeURIComponent(symbol)}&type=${types}&period1=${p1}&period2=${p2}`));
    } catch (e) { lastErr = e; }
  }
  throw new Error(`timeseries ${symbol}: ${lastErr?.message}`);
}

// --- quoteSummary needs a session cookie and a matching crumb -------------------------
let session = null, sessionPromise = null;
const cookiesFrom = res => (res.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).filter(Boolean);

async function newSession() {
  let cookies = [];
  for (const url of ['https://fc.yahoo.com/', 'https://finance.yahoo.com/quote/AAPL/']) {
    try {
      const r = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(15000) });
      cookies = cookiesFrom(r);
      if (cookies.length) break;
    } catch { /* try next */ }
  }
  if (!cookies.length) throw new Error('Yahoo did not set a cookie');
  const cookie = cookies.join('; ');
  let status;
  for (const host of ['query2', 'query1']) {
    const r = await fetch(`https://${host}.finance.yahoo.com/v1/test/getcrumb`, { headers: { 'User-Agent': UA, cookie, Accept: '*/*', Referer: 'https://finance.yahoo.com/' }, signal: AbortSignal.timeout(15000) });
    const crumb = (await r.text()).trim();
    status = r.status;
    if (r.ok && crumb && crumb.length <= 40 && !/[<{\s]/.test(crumb)) return { cookie, crumb, t: Date.now() };
  }
  throw new Error(`crumb HTTP ${status}`);
}

let sessionFailedAt = 0;
async function getSession(fresh = false) {
  if (!fresh && session && Date.now() - session.t < 6 * 3600e3) return session;
  // Yahoo answers 429 if we keep asking; after a failure, wait 20 minutes before trying again.
  if (Date.now() - sessionFailedAt < 20 * 60e3) throw new Error('waiting after Yahoo refused a session (429)');
  sessionPromise ||= newSession().then(s => (session = s)).catch(e => { sessionFailedAt = Date.now(); throw e; }).finally(() => { sessionPromise = null; });
  return sessionPromise;
}

const QS_MODULES = ['summaryDetail', 'defaultKeyStatistics', 'financialData', 'majorHoldersBreakdown', 'earningsHistory', 'earningsTrend', 'calendarEvents', 'assetProfile'];

export async function fetchQuoteSummary(symbol) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const s = await getSession(attempt > 0);
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${QS_MODULES.join(',')}&crumb=${encodeURIComponent(s.crumb)}`;
    try {
      const json = await getJson(url, { cookie: s.cookie });
      const r = json?.quoteSummary?.result?.[0];
      if (!r) throw new Error(json?.quoteSummary?.error?.description || 'no data');
      return r;
    } catch (e) { if (attempt) throw new Error(`quoteSummary ${symbol}: ${e.message}`); }
  }
}

// --- Derived, plain-English-ready numbers -------------------------------------------------
const raw = v => (v && typeof v === 'object' ? v.raw : v) ?? null;
// Growth vs a base that may be negative (a loss): measured against the size of the base.
const growth = (now, before) => now != null && before != null && before !== 0 ? (now - before) / Math.abs(before) * 100 : null;
const r1 = v => v == null || !isFinite(v) ? null : Math.round(v * 10) / 10;
const LENDERS = new Set(['Banks', 'Financials']);

// Same quarter one year earlier (4 quarters back), matched by date so gaps don't mislead.
function yoyQuarter(q, i) {
  const d = new Date(q[i].date); d.setFullYear(d.getFullYear() - 1);
  return q.find(x => Math.abs(new Date(x.date) - d) < 40 * 86400e3);
}

const MONEY = ['totalRevenue', 'netIncome', 'dilutedEPS', 'basicEPS', 'totalDebt', 'stockholdersEquity', 'operatingCashFlow', 'freeCashFlow', 'cashAndCashEquivalents', 'operatingIncome', 'interestExpense'];
// Convert statements to rupees so they compare with the share price and with other companies.
function toInr(ts, fx) {
  if (!ts.currency || ts.currency === 'INR' || !fx) return ts;
  const conv = p => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, MONEY.includes(k) ? v * fx : v]));
  return { ...ts, annual: ts.annual.map(conv), quarterly: ts.quarterly.map(conv) };
}

export function deriveFundamentals(ts0 = { annual: [], quarterly: [] }, qs = null, { price = null, sector = '', fx = {} } = {}) {
  const ts = toInr(ts0, fx[ts0.currency]);
  const A = ts.annual, Q = ts.quarterly, a0 = A.at(-1), a1 = A.at(-2), a3 = A.at(-4);
  const q0 = Q.at(-1), qPrev = Q.at(-2);
  const fd = qs?.financialData || {}, sd = qs?.summaryDetail || {}, ks = qs?.defaultKeyStatistics || {}, mh = qs?.majorHoldersBreakdown || {};
  const lender = LENDERS.has(sector);

  const qYoY = (q, f) => { if (!q) return null; const i = Q.indexOf(q), b = yoyQuarter(Q, i); return b ? growth(q[f], b[f]) : null; };
  const cagr = (f) => a0?.[f] > 0 && a3?.[f] > 0 ? (Math.pow(a0[f] / a3[f], 1 / 3) - 1) * 100 : null;

  // Trailing EPS: last 4 quarters if we have them, else the latest year.
  const sharesNow = (Q.at(-1)?.ordinarySharesNumber) ?? a0?.ordinarySharesNumber ?? null;
  const qEps = q => q.dilutedEPS ?? q.basicEPS ?? (q.netIncome != null && sharesNow ? q.netIncome / sharesNow : null);
  const last4 = Q.slice(-4).map(qEps);
  const annualEps = a0 ? a0.dilutedEPS ?? a0.basicEPS ?? (a0.netIncome != null && sharesNow ? a0.netIncome / sharesNow : null) : null;
  const epsTTM = last4.length === 4 && last4.every(v => v != null) ? last4.reduce((x, y) => x + y, 0) : annualEps;
  const pe = raw(sd.trailingPE) ?? (price && epsTTM > 0 ? price / epsTTM : null);
  const equity = a0?.stockholdersEquity ?? null, shares = sharesNow;
  const pb = raw(ks.priceToBook) ?? (price && equity > 0 && shares ? price / (equity / shares) : null);
  const debt = a0?.totalDebt ?? raw(fd.totalDebt);
  const de = debt != null && equity > 0 ? debt / equity : (raw(fd.debtToEquity) != null ? raw(fd.debtToEquity) / 100 : null);

  const hist = (qs?.earningsHistory?.history || []).map(h => ({
    quarter: h.quarter?.fmt || (raw(h.quarter) ? new Date(raw(h.quarter) * 1000).toISOString().slice(0, 10) : null),
    estimate: raw(h.epsEstimate), actual: raw(h.epsActual),
    surprisePct: raw(h.epsEstimate) && raw(h.epsActual) != null ? (raw(h.epsActual) - raw(h.epsEstimate)) / Math.abs(raw(h.epsEstimate)) * 100 : null,
  })).filter(h => h.estimate != null && h.actual != null);
  const trend = (qs?.earningsTrend?.trend || []).map(t => ({
    period: t.period, endDate: t.endDate, epsGrowth: raw(t.growth) != null ? raw(t.growth) * 100 : null,
    revenueEstimate: raw(t.revenueEstimate?.avg), revenueGrowth: raw(t.revenueEstimate?.growth) != null ? raw(t.revenueEstimate.growth) * 100 : null,
    analysts: raw(t.earningsEstimate?.numberOfAnalysts),
  }));
  const nextResults = (qs?.calendarEvents?.earnings?.earningsDate || []).map(raw).filter(Boolean).map(t => t * 1000).sort()[0] || null;

  return {
    available: { statements: !!(A.length || Q.length), market: !!qs }, reportedIn: ts0.currency || 'INR', fxConverted: !!(ts0.currency && ts0.currency !== 'INR' && fx[ts0.currency]),
    lender,
    latestYear: a0?.date || null, latestQuarter: q0?.date || null,
    revenue: a0?.totalRevenue ?? null, profit: a0?.netIncome ?? null,
    revenueGrowth: r1(growth(a0?.totalRevenue, a1?.totalRevenue)), profitGrowth: r1(growth(a0?.netIncome, a1?.netIncome)),
    revenueCagr3: r1(cagr('totalRevenue')), profitCagr3: r1(cagr('netIncome')),
    qRevenueYoY: r1(qYoY(q0, 'totalRevenue')), qProfitYoY: r1(qYoY(q0, 'netIncome')),
    prevQRevenueYoY: r1(qYoY(qPrev, 'totalRevenue')), prevQProfitYoY: r1(qYoY(qPrev, 'netIncome')),
    margin: a0?.netIncome != null && a0?.totalRevenue ? r1(a0.netIncome / a0.totalRevenue * 100) : null,
    operatingCashFlow: a0?.operatingCashFlow ?? raw(fd.operatingCashflow), freeCashFlow: a0?.freeCashFlow ?? raw(fd.freeCashflow),
    cashConversion: a0?.operatingCashFlow != null && a0?.netIncome > 0 ? r1(a0.operatingCashFlow / a0.netIncome * 100) : null,
    debt, cash: a0?.cashAndCashEquivalents ?? null, equity, debtToEquity: de == null ? null : Math.round(de * 100) / 100,
    interestCover: a0?.operatingIncome != null && a0?.interestExpense > 0 ? r1(a0.operatingIncome / a0.interestExpense) : null,
    epsTTM: epsTTM == null ? null : Math.round(epsTTM * 100) / 100, pe: r1(pe), pb: r1(pb),
    marketCap: raw(sd.marketCap), dividendYield: raw(sd.dividendYield) != null ? r1(raw(sd.dividendYield) * 100) : null,
    roe: raw(fd.returnOnEquity) != null ? r1(raw(fd.returnOnEquity) * 100) : (a0?.netIncome != null && equity > 0 ? r1(a0.netIncome / equity * 100) : null),
    promoterPct: raw(mh.insidersPercentHeld) != null ? r1(raw(mh.insidersPercentHeld) * 100) : null,
    institutionsPct: raw(mh.institutionsPercentHeld) != null ? r1(raw(mh.institutionsPercentHeld) * 100) : null,
    analystTarget: raw(fd.targetMeanPrice), analystCount: raw(fd.numberOfAnalystOpinions), analystView: fd.recommendationKey || null,
    beta: raw(ks.beta), nextResults,
    earningsHistory: hist, estimates: trend,
    summary: qs?.assetProfile?.longBusinessSummary || null, industry: qs?.assetProfile?.industry || null,
    annual: A.slice(-5).map(p => ({ date: p.date, revenue: p.totalRevenue ?? null, profit: p.netIncome ?? null, debt: p.totalDebt ?? null, ocf: p.operatingCashFlow ?? null, eps: p.dilutedEPS ?? null })),
    quarterly: Q.slice(-6).map(p => ({ date: p.date, revenue: p.totalRevenue ?? null, profit: p.netIncome ?? null, eps: qEps(p) })),
  };
}

// Cache: fundamentals change once a quarter, so a day is plenty.
const cache = new Map();
export const fundamentalsStatus = { ok: 0, failed: 0, lastError: null, crumb: null };

export const fxRates = { USD: null };

export async function getFundamentals(stock, price) {
  const hit = cache.get(stock.sym);
  if (hit && Date.now() - hit.t < 24 * 3600e3) return { ...hit.data, ...priceDependent(hit, price) };
  const [ts, qs] = await Promise.allSettled([fetchTimeseries(stock.yahoo), fetchQuoteSummary(stock.yahoo)]);
  if (ts.status === 'rejected' && qs.status === 'rejected') {
    fundamentalsStatus.failed++; fundamentalsStatus.lastError = ts.reason.message;
    if (hit) return hit.data; // keep serving stale data rather than nothing
    throw ts.reason;
  }
  fundamentalsStatus.ok++;
  fundamentalsStatus.crumb = qs.status === 'fulfilled' ? 'ok' : qs.reason.message;
  const entry = { t: Date.now(), ts: ts.value || { annual: [], quarterly: [] }, qs: qs.value || null, sector: stock.sector };
  entry.data = deriveFundamentals(entry.ts, entry.qs, { price, sector: stock.sector, fx: fxRates });
  cache.set(stock.sym, entry);
  return entry.data;
}

// PE and PB move with the price, so recompute those from cached statements.
function priceDependent(hit, price) {
  if (!price) return {};
  const d = deriveFundamentals(hit.ts, hit.qs, { price, sector: hit.sector, fx: fxRates });
  return { pe: d.pe, pb: d.pb };
}

export const cachedFundamentals = sym => cache.get(sym)?.data || null;
