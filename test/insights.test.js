import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTimeseries, deriveFundamentals } from '../lib/fundamentals.js';
import { classifyHeadline, mentionsCompany, parseNseAnnouncements } from '../lib/stocknews.js';
import { parseBhavcopy, deliveryFor } from '../lib/delivery.js';
import { explainMove, battle, radar, portfolioRisk, analystScorecard, signalTrackRecord, sessionFraction, sectorMomentum } from '../lib/insights.js';
import { offlineTutor } from '../lib/ai.js';
import { scoreStock } from '../lib/signals.js';

const series = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const mkBars = (close, t0 = Date.UTC(2025, 0, 1)) => ({ time: close.map((_, i) => t0 + i * 864e5), close, open: close, high: close.map(c => c * 1.01), low: close.map(c => c * 0.99), volume: close.map(() => 1e6) });
const ts = (type, rows) => ({ meta: { type: [type] }, timestamp: rows.map(() => 0), [type]: rows.map(([d, v]) => ({ asOfDate: d, periodType: '12M', reportedValue: { raw: v } })) });

const TS = { timeseries: { result: [
  ts('annualTotalRevenue', [['2022-03-31', 100e9], ['2023-03-31', 120e9], ['2024-03-31', 130e9], ['2025-03-31', 150e9]]),
  ts('annualNetIncome', [['2022-03-31', 10e9], ['2023-03-31', 12e9], ['2024-03-31', 15e9], ['2025-03-31', 18e9]]),
  ts('annualTotalDebt', [['2025-03-31', 20e9]]), ts('annualStockholdersEquity', [['2025-03-31', 80e9]]),
  ts('annualOperatingCashFlow', [['2025-03-31', 20e9]]), ts('annualOrdinarySharesNumber', [['2025-03-31', 1e9]]),
  ts('quarterlyTotalRevenue', [['2024-06-30', 34e9], ['2024-09-30', 36e9], ['2024-12-31', 38e9], ['2025-03-31', 42e9], ['2025-06-30', 40e9], ['2025-09-30', 45e9]]),
  ts('quarterlyNetIncome', [['2024-06-30', 4e9], ['2024-09-30', 4e9], ['2024-12-31', 4.5e9], ['2025-03-31', 5.5e9], ['2025-06-30', 4.6e9], ['2025-09-30', 5.6e9]]),
  ts('quarterlyDilutedEPS', [['2024-12-31', 4.5], ['2025-03-31', 5.5], ['2025-06-30', 4.6], ['2025-09-30', 5.6]]),
  { meta: { type: ['annualFreeCashFlow'] } },
] } };

test('timeseries parses into periods and derives growth, debt and valuation', () => {
  const t = parseTimeseries(TS);
  assert.equal(t.annual.length, 4); assert.equal(t.quarterly.length, 6);
  assert.equal(t.annual.at(-1).totalRevenue, 150e9);
  const f = deriveFundamentals(t, null, { price: 400, sector: 'IT' });
  assert.equal(f.revenueGrowth, 15.4);
  assert.equal(f.profitGrowth, 20);
  assert.equal(f.debtToEquity, 0.25);
  assert.equal(f.qRevenueYoY, 25);           // 45 vs 36 a year earlier
  assert.equal(f.qProfitYoY, 40);            // 5.6 vs 4.0
  assert.equal(f.epsTTM, 20.2); assert.equal(f.pe, 19.8);
  assert.equal(f.pb, 5);                     // 400 / (80e9 / 1e9)
  assert.equal(f.cashConversion, 111.1);
  assert.equal(f.lender, false);
  assert.equal(f.promoterPct, null);         // no quoteSummary: unknown, not zero
});

test('growth against a loss year is measured from the size of the loss', () => {
  const f = deriveFundamentals({ annual: [{ date: '2024', netIncome: -10 }, { date: '2025', netIncome: 5 }], quarterly: [] });
  assert.equal(f.profitGrowth, 150);
});

test('quoteSummary fields map to promoter holding and analyst history', () => {
  const qs = { majorHoldersBreakdown: { insidersPercentHeld: { raw: 0.503 } }, summaryDetail: { trailingPE: { raw: 22.4 } },
    earningsHistory: { history: [{ quarter: { fmt: '2025-06-30' }, epsEstimate: { raw: 10 }, epsActual: { raw: 11 }, surprisePercent: { raw: 0.1 } }] } };
  const f = deriveFundamentals({ annual: [], quarterly: [] }, qs);
  assert.equal(f.promoterPct, 50.3); assert.equal(f.pe, 22.4);
  assert.deepEqual(f.earningsHistory[0], { quarter: '2025-06-30', estimate: 10, actual: 11, surprisePct: 10 });
});

test('headlines are split into reported news and speculation', () => {
  assert.equal(classifyHeadline('Infosys Q2 profit rises 13% to ₹7,364 crore'), 'reported');
  assert.equal(classifyHeadline('Tata Motors may raise prices from January'), 'speculation');
  assert.equal(classifyHeadline('Adani group in talks to buy cement firm, sources say'), 'speculation');
  assert.equal(classifyHeadline('Is HDFC Bank a buy now?'), 'speculation');
});

test('company name matching ignores generic words', () => {
  const st = { sym: 'ETERNAL', name: 'Eternal (Zomato)' };
  assert.ok(mentionsCompany('Zomato shares jump after Blinkit numbers', st));
  assert.ok(!mentionsCompany('Markets end higher on Friday', st));
  assert.ok(mentionsCompany('M&M SUV sales rise', { sym: 'M&M', name: 'Mahindra & Mahindra' }));
});

test('NSE announcements and bhavcopy delivery parse', () => {
  const a = parseNseAnnouncements([{ desc: 'Outcome of Board Meeting', attchmntText: 'Dividend declared', an_dt: '02-Dec-2026 18:01:00', attchmntFile: 'https://nsearchives.nseindia.com/x.pdf' }]);
  assert.equal(a[0].title, 'Outcome of Board Meeting: Dividend declared'); assert.equal(a[0].kind, 'filing');
  const csv = d => `SYMBOL, SERIES, DATE1, PREV_CLOSE, TTL_TRD_QNTY, DELIV_QTY, DELIV_PER\nINFY, EQ, ${d}, 1500, 1000, ${d === '03-Dec-2026' ? 800 : 400}, ${d === '03-Dec-2026' ? 80 : 40}\nINFY, BL, ${d}, 1, 1, 1, 1`;
  const days = ['03-Dec-2026', '02-Dec-2026', '01-Dec-2026'].map(d => parseBhavcopy(csv(d)));
  assert.equal(days[0].INFY.delivPct, 80);
  assert.deepEqual(deliveryFor('INFY', days), { date: '03-Dec-2026', delivPct: 80, avgPct: 40, qtyRatio: 2, sessions: 2 });
  assert.equal(deliveryFor('TCS', days), null);
});

const row = (sym, sector, changePct, extra = {}) => ({ sym, name: sym + ' Ltd', sector, price: 100, changePct, signal: { price: 100, volRatio: 1, sma200: 90, ret20: 2, rsi: 55, hi52: 120, lo52: 80, score: 2, ...extra } });

test('why-moving separates company, sector and market moves', () => {
  const peers = [row('A', 'IT', 5), row('B', 'IT', 0.2), row('C', 'IT', -0.1)];
  const stock = explainMove({ stock: row('A', 'IT', 5, { volRatio: 2.5 }), peers, sector: { name: 'IT', changePct: 0.3 }, nifty: { changePct: 0.1 } });
  assert.equal(stock.driver, 'stock');
  assert.match(stock.headline, /company-specific move on heavy volume/);
  assert.ok(stock.gaps.some(g => /no filing or news/.test(g)));
  const sect = explainMove({ stock: row('A', 'IT', 3), peers, sector: { name: 'IT', changePct: 2.8 }, nifty: { changePct: 0.4 } });
  assert.equal(sect.driver, 'sector');
  const mkt = explainMove({ stock: row('A', 'IT', -2), peers, sector: { name: 'IT', changePct: -1.9 }, nifty: { changePct: -1.8 } });
  assert.equal(mkt.driver, 'market');
  const thin = explainMove({ stock: row('A', 'IT', 4, { volRatio: 0.5 }), peers, sector: null, nifty: null, evidence: { news: [{ title: 'x may y', kind: 'speculation' }, { title: 'A wins order', kind: 'reported' }], filings: [] } });
  assert.match(thin.headline, /thin volume/); assert.equal(thin.speculation.length, 1); assert.equal(thin.reported.length, 1);
});

test('part-day volume is judged against the share of the session gone', () => {
  const noon = new Date(Date.UTC(2026, 11, 3, 6, 45)); // 12:15 IST: 180 of 375 minutes
  assert.equal(Math.round(sessionFraction(noon, true) * 100), 48);
  assert.equal(sessionFraction(noon, false), 1);
});

test('battle picks a winner per round and explains why', () => {
  const up = series(260, i => 100 + i * 0.2), choppy = series(260, i => 100 + 15 * Math.sin(i / 5));
  const A = { ...row('AAA', 'IT', 1), closes: up, f: { revenueCagr3: 15, profitCagr3: 20, cashConversion: 110, debtToEquity: 0.1, pe: 30, promoterPct: 60 } };
  const B = { ...row('BBB', 'IT', 1, { score: -3 }), closes: choppy, f: { revenueCagr3: 8, profitCagr3: 5, cashConversion: 70, debtToEquity: 1.4, pe: 18, promoterPct: null } };
  const r = battle(A, B);
  const w = Object.fromEntries(r.categories.map(c => [c.key, c.winner]));
  assert.deepEqual(w, { revenue: 'a', profit: 'a', cash: 'a', debt: 'a', valuation: 'b', promoter: null, risk: 'a', momentum: 'a' });
  assert.match(r.verdict, /AAA Ltd wins 6 of 7/);
  assert.match(r.categories.find(c => c.key === 'promoter').why, /Not enough data for BBB/);
  assert.equal(r.crossSector, null);
  const bank = battle({ ...A, f: { ...A.f, lender: true } }, B);
  assert.match(bank.categories.find(c => c.key === 'debt').why, /borrow to lend/);
});

test('radar finds momentum sectors, improving results and milestones', () => {
  const rising = series(130, i => 100 + i * 0.1 + (i > 100 ? (i - 100) * 0.8 : 0));
  const s = sectorMomentum([{ name: 'IT', closes: rising }, { name: 'Metal', closes: series(130, i => 200 - i) }], series(130, () => 100));
  assert.equal(s[0].name, 'IT'); assert.equal(s[0].gaining, true); assert.equal(s[1].gaining, false);
  const rows = [row('X', 'IT', 1, { price: 119, hi52: 120 }), row('Y', 'IT', 0, { volRatio: 3 })];
  const f = { X: { qRevenueYoY: 12, prevQRevenueYoY: 8, qProfitYoY: 25, prevQProfitYoY: 10, latestQuarter: '2025-09-30' } };
  const out = radar({ rows, sectors: [], fundamentals: f });
  assert.equal(out.improving[0].sym, 'X');
  assert.equal(out.unusual[0].sym, 'Y');
  assert.equal(out.milestones[0].kind, '52-week high');
});

test('portfolio risk flags concentration, sector, overlap and debt', () => {
  const close = series(260, i => 100 + i * 0.1 + Math.sin(i) * 2);
  const nifty = mkBars(close);
  const rows = [row('HDFCBANK', 'Banks', 1), row('ICICIBANK', 'Banks', 1), row('TCS', 'IT', -1)];
  const bars = { HDFCBANK: mkBars(close.map(c => c * 2)), ICICIBANK: mkBars(close.map(c => c * 3)), TCS: mkBars(series(260, i => 100 + Math.cos(i * 1.7) * 3)) };
  const fundamentals = { HDFCBANK: { lender: true, debtToEquity: 6 }, ICICIBANK: { lender: true, debtToEquity: 5 }, TCS: { debtToEquity: 1.5 } };
  const r = portfolioRisk([{ sym: 'HDFCBANK', qty: 50, avgPrice: 90 }, { sym: 'ICICIBANK', qty: 30, avgPrice: 100 }, { sym: 'TCS', qty: 10, avgPrice: 100 }, { sym: 'NOPE', qty: 1 }], { rows, bars, fundamentals, nifty });
  assert.equal(r.total, 9000); assert.equal(r.cost, 8500); assert.equal(r.pnl, 500); assert.equal(r.pnlCoverage, '3 of 3');
  assert.deepEqual(r.unknown, ['NOPE']);
  assert.equal(r.sectors[0].name, 'Banks'); assert.equal(r.sectors[0].weight, 88.9);
  const titles = r.flags.map(f => f.title);
  assert.ok(titles.includes('One stock dominates')); assert.ok(titles.includes('Too much in one sector')); assert.ok(titles.includes('Concentration risk'));
  assert.equal(r.similar[0].sameSector, true);
  assert.deepEqual(r.debtHeavy.map(d => d.name), ['TCS Ltd']); // banks excluded: lending is their business
  assert.equal(r.declines.worstDays.length, 5);
  assert.ok(r.declines.beta > 0.5);
  assert.equal(portfolioRisk([], { rows, bars }).error.length > 0, true);
});

test('prediction vs reality: analyst scorecard and our own track record', () => {
  const f = { A: { earningsHistory: [{ quarter: '2025-03-31', estimate: 10, actual: 9, surprisePct: -10 }, { quarter: '2025-06-30', estimate: 10, actual: 12, surprisePct: 20 }] } };
  const sc = analystScorecard([row('A', 'IT', 0), row('B', 'IT', 0)], f);
  assert.equal(sc.length, 1); assert.equal(sc[0].record, '1 of 2'); assert.equal(sc[0].surprisePct, 20);
  const up = mkBars(series(250, i => 100 + i)), down = mkBars(series(250, i => 400 - i));
  const tr = signalTrackRecord([{ sym: 'U', name: 'Up' }, { sym: 'D', name: 'Down' }], { U: up, D: down }, mkBars(series(250, i => 100 + i * 0.3)), 20);
  assert.ok(scoreStock(up) && tr.buys.list[0].sym === 'U' && tr.sells.list[0].sym === 'D');
  assert.equal(tr.buys.hits, 1); assert.equal(tr.sells.hits, 1);
});

test('offline tutor answers with glossary and real numbers', () => {
  const r = offlineTutor('What is PE ratio?', {});
  assert.match(r.answer, /price to earnings/); assert.equal(r.ai, false);
  const f = { quarterly: [{ date: '2025-06-30', revenue: 1e10, profit: 1e9 }], qRevenueYoY: 10, qProfitYoY: -5, pe: 25 };
  const r2 = offlineTutor('Why did profit decline?', { stock: { name: 'Infosys' }, fundamentals: f });
  assert.match(r2.answer, /Infosys's recent quarters: 2025-06-30: revenue ₹1,000 crore, profit ₹100 crore/);
  assert.match(r2.answer, /higher costs/);
});

test('dollar-reporting companies are converted to rupees and EPS falls back to profit / shares', () => {
  const usd = { timeseries: { result: [
    { meta: { type: ['annualTotalRevenue'] }, annualTotalRevenue: [{ asOfDate: '2025-03-31', currencyCode: 'USD', reportedValue: { raw: 19e9 } }, { asOfDate: '2026-03-31', currencyCode: 'USD', reportedValue: { raw: 20e9 } }] },
    { meta: { type: ['annualNetIncome'] }, annualNetIncome: [{ asOfDate: '2026-03-31', currencyCode: 'USD', reportedValue: { raw: 3e9 } }] },
    { meta: { type: ['annualStockholdersEquity'] }, annualStockholdersEquity: [{ asOfDate: '2026-03-31', currencyCode: 'USD', reportedValue: { raw: 12e9 } }] },
    { meta: { type: ['annualOrdinarySharesNumber'] }, annualOrdinarySharesNumber: [{ asOfDate: '2026-03-31', reportedValue: { raw: 4e9 } }] },
  ] } };
  const t = parseTimeseries(usd);
  assert.equal(t.currency, 'USD');
  const f = deriveFundamentals(t, null, { price: 1500, sector: 'IT', fx: { USD: 90 } });
  assert.equal(f.revenue, 1800e9); assert.equal(f.fxConverted, true);
  assert.equal(f.epsTTM, 67.5);   // 3e9 * 90 / 4e9
  assert.equal(f.pe, 22.2); assert.equal(f.pb, 5.6);
  assert.equal(f.revenueGrowth, 5.3); // growth unaffected by the conversion
});
