// The "smart" features. Pure functions over data the server already has, so they are
// easy to test and every conclusion comes with the numbers behind it.
import { sma, rsi } from './indicators.js';
import { scoreStock, rankPicks } from './signals.js';

const r1 = v => v == null || !isFinite(v) ? null : Math.round(v * 10) / 10;
const r2 = v => v == null || !isFinite(v) ? null : Math.round(v * 100) / 100;
const sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%';
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const pct = (a, b) => (a / b - 1) * 100;
const crore = v => v == null ? '—' : '₹' + Math.round(v / 1e7).toLocaleString('en-IN') + ' cr';

// Which NSE sector index best represents each stock's business.
export const SECTOR_INDEX = {
  Banks: 'Bank', Financials: 'Financials', IT: 'IT', Auto: 'Auto', Pharma: 'Pharma', Healthcare: 'Pharma', FMCG: 'FMCG',
  'Metals & Mining': 'Metal', Energy: 'Energy', Power: 'Energy', 'Capital Goods': 'Infra', Cement: 'Infra', Telecom: 'Infra',
};

// Share of today's NSE session (9:15 to 15:30 IST) that has passed, so part-day volume can be judged fairly.
export function sessionFraction(now = new Date(), open = true) {
  if (!open) return 1;
  const ist = new Date(now.getTime() + 5.5 * 3600e3), mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return Math.min(1, Math.max(0.05, (mins - 555) / 375));
}

const dailyReturns = c => c.slice(1).map((v, i) => v / c[i] - 1);
function maxDrawdown(c) {
  let peak = c[0], mdd = 0;
  for (const v of c) { peak = Math.max(peak, v); mdd = Math.min(mdd, v / peak - 1); }
  return mdd * 100;
}
const volatility = c => { const r = dailyReturns(c), m = avg(r); return r.length > 20 ? Math.sqrt(avg(r.map(x => (x - m) ** 2)) * 252) * 100 : null; };

// ------------------------------------------------------------------------------------------
// 1. Why is this stock moving?
// ------------------------------------------------------------------------------------------
export function explainMove({ stock, peers = [], sector = null, nifty = null, evidence = { news: [], filings: [] }, delivery = null, fundamentals = null, marketOpen = false, now = new Date() }) {
  const s = stock.signal || {};
  const chg = stock.changePct ?? 0, dir = chg >= 0 ? 'up' : 'down';
  const peerChg = avg(peers.filter(p => p.sym !== stock.sym).map(p => p.changePct));
  const secChg = sector?.changePct ?? peerChg;
  const secName = sector?.name ? `Nifty ${sector.name}` : `${stock.sector} peers`;
  const mkt = nifty?.changePct ?? null;
  const checks = [];

  // Price vs sector vs market
  const rel = secChg == null ? chg : chg - secChg;
  let driver;
  if (Math.abs(chg) < 0.5) driver = 'quiet';
  else if (secChg != null && Math.sign(secChg) === Math.sign(chg) && Math.abs(secChg) >= 0.5 && Math.abs(rel) < Math.abs(chg) * 0.5)
    driver = mkt != null && Math.sign(mkt) === Math.sign(chg) && Math.abs(mkt) >= Math.abs(secChg) * 0.6 ? 'market' : 'sector';
  else driver = 'stock';
  const driverText = {
    quiet: `A small move (${sgn(chg)}). Nothing unusual to explain today.`,
    market: `The whole market is moving: Nifty ${sgn(mkt)}, ${secName} ${sgn(secChg)}. ${stock.name} is mostly going with the flow.`,
    sector: `This looks sector-wide: ${secName} is ${sgn(secChg)} and ${stock.name} is ${sgn(chg)}, so most of the move is shared with similar companies.`,
    stock: `This is specific to ${stock.name}: it is ${sgn(chg)} while ${secName} is ${secChg == null ? 'unavailable' : sgn(secChg)}${mkt != null ? ` and the Nifty is ${sgn(mkt)}` : ''}. Something about the company itself is driving it.`,
  }[driver];
  checks.push({ label: 'Stock vs sector vs market', status: 'confirmed', text: driverText });

  // Volume, adjusted for how much of the session has passed
  const frac = sessionFraction(now, marketOpen);
  const vr = s.volRatio != null ? s.volRatio / frac : null;
  if (vr != null) {
    const paceNote = marketOpen ? ` (on pace for ${r1(vr)}x a normal day, ${Math.round(frac * 100)}% of the session done)` : ` (${r1(vr)}x its 20-day average)`;
    const t = vr >= 1.5 ? `Supported by volume: heavy trading${paceNote}. Big volume means many investors acted, so the move is more believable.`
      : vr >= 0.8 ? `Normal volume${paceNote}. The move is real but not backed by unusual buying or selling.`
      : `Thin volume${paceNote}. Moves on low volume are easier to reverse, so treat this one with caution.`;
    checks.push({ label: 'Volume', status: 'confirmed', strength: vr >= 1.5 ? 'strong' : vr >= 0.8 ? 'normal' : 'weak', text: t });
  }

  if (delivery) {
    const hi = delivery.avgPct != null && delivery.delivPct >= delivery.avgPct + 10;
    checks.push({ label: 'Delivery (last session)', status: 'confirmed',
      text: `${r1(delivery.delivPct)}% of shares traded on ${delivery.date} were taken for delivery${delivery.avgPct != null ? ` vs a ${delivery.avgPct}% average` : ''}.` +
        (hi ? ' That is well above normal, a sign of investors buying to hold rather than day-trading.' : '') });
  }

  // Results around today?
  const lastQ = fundamentals?.earningsHistory?.at(-1);
  const nr = fundamentals?.nextResults;
  if (nr && Math.abs(nr - now.getTime()) < 3 * 86400e3)
    checks.push({ label: 'Quarterly results', status: 'confirmed', text: `Results are scheduled around ${new Date(nr).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}. Moves near results day are often a reaction to the numbers.` });
  if (lastQ?.quarter && now - new Date(lastQ.quarter) < 75 * 86400e3 && lastQ.surprisePct != null)
    checks.push({ label: 'Latest results vs expectations', status: 'confirmed', text: `Last quarter's EPS was ₹${r2(lastQ.actual)} vs the analyst estimate of ₹${r2(lastQ.estimate)} (${lastQ.surprisePct >= 0 ? 'beat' : 'miss'} by ${Math.abs(r1(lastQ.surprisePct))}%).` });

  // Trend context
  if (s.sma200 != null) checks.push({ label: 'Bigger picture', status: 'confirmed',
    text: `Price is ${s.price > s.sma200 ? 'above' : 'below'} its 200-day average (₹${s.sma200}), and it has moved ${sgn(s.ret20)} over the last month. RSI is ${s.rsi}${s.rsi > 70 ? ', which is stretched' : s.rsi < 30 ? ', which is oversold' : ''}.` });

  const filings = (evidence.filings || []).slice(0, 5);
  const reported = (evidence.news || []).filter(n => n.kind === 'reported').slice(0, 6);
  const speculation = (evidence.news || []).filter(n => n.kind === 'speculation').slice(0, 5);
  const headline = Math.abs(chg) < 0.5 ? `${stock.name} is roughly flat today (${sgn(chg)})`
    : `${stock.name} is ${dir} ${Math.abs(chg).toFixed(2)}% today: ${{ market: 'a market-wide move', sector: 'a sector-wide move', stock: 'a company-specific move' }[driver]}${vr != null ? (vr >= 1.5 ? ' on heavy volume' : vr < 0.8 ? ' on thin volume' : '') : ''}`;
  const gaps = [];
  if (driver === 'stock' && !filings.length && !reported.length) gaps.push('We found no filing or news report that explains this company-specific move. Unexplained moves can come from block deals, fund flows or news not yet public, so be careful.');
  if (!evidence.sources?.nse) gaps.push('NSE filings could not be loaded right now; check the company page on nseindia.com for official announcements.');

  return { sym: stock.sym, name: stock.name, sector: stock.sector, price: stock.price, changePct: chg, driver, headline, checks, filings, reported, speculation, gaps,
    nseUrl: `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(stock.sym)}` };
}

// ------------------------------------------------------------------------------------------
// 6. Stock Battle
// ------------------------------------------------------------------------------------------
export function battle(A, B) {
  const fa = A.f || {}, fb = B.f || {};
  const cats = [];
  const lendNote = fa.lender || fb.lender ? ' Banks and finance companies borrow to lend, so their debt is not comparable with other businesses.' : '';
  const cmp = (key, label, va, vb, better, fmt, explain) => {
    let winner = null;
    if (va != null && vb != null) winner = va === vb ? 'tie' : (better === 'high' ? va > vb : va < vb) ? 'a' : 'b';
    const w = winner === 'a' ? A : winner === 'b' ? B : null;
    const why = va == null || vb == null ? `Not enough data for ${va == null ? A.name : B.name}.` : explain(w, va, vb);
    cats.push({ key, label, a: va == null ? null : fmt(va), b: vb == null ? null : fmt(vb), winner, why });
  };
  const pctF = v => sgn(v);
  cmp('revenue', 'Revenue growth', fa.revenueCagr3 ?? fa.revenueGrowth, fb.revenueCagr3 ?? fb.revenueGrowth, 'high', pctF,
    (w, a, b) => w ? `${w.name} is growing sales faster (${fa.revenueCagr3 != null && fb.revenueCagr3 != null ? '3-year yearly average' : 'latest year'}: ${pctF(Math.max(a, b))} vs ${pctF(Math.min(a, b))}). Faster sales growth usually means rising demand for what it sells.` : 'Both are growing sales at the same pace.');
  cmp('profit', 'Profit growth', fa.profitCagr3 ?? fa.profitGrowth, fb.profitCagr3 ?? fb.profitGrowth, 'high', pctF,
    (w, a, b) => w ? `${w.name} grew profit faster (${pctF(Math.max(a, b))} vs ${pctF(Math.min(a, b))}). Profit growing faster than sales means the business is becoming more efficient.` : 'Profit growth is level.');
  cmp('cash', 'Cash flow quality', fa.cashConversion, fb.cashConversion, 'high', v => Math.round(v) + '%',
    (w, a, b) => w ? `${w.name} turns more of its reported profit into real cash (${Math.round(Math.max(a, b))}% vs ${Math.round(Math.min(a, b))}% of profit came in as operating cash). Profit that shows up as cash is harder to fake.` : 'Both convert profit to cash equally well.');
  cmp('debt', 'Debt', fa.lender ? null : fa.debtToEquity, fb.lender ? null : fb.debtToEquity, 'low', v => v.toFixed(2) + 'x equity',
    (w, a, b) => w ? `${w.name} carries less debt (${Math.min(a, b).toFixed(2)}x vs ${Math.max(a, b).toFixed(2)}x its equity). Lower debt means less risk if business slows or rates rise.` : 'Debt levels are the same.');
  if (fa.lender || fb.lender) cats.at(-1).why = (cats.at(-1).winner ? cats.at(-1).why : 'Skipped.') + lendNote;
  cmp('valuation', 'Valuation (PE)', fa.pe > 0 ? fa.pe : null, fb.pe > 0 ? fb.pe : null, 'low', v => v.toFixed(1) + 'x',
    (w, a, b) => w ? `${w.name} is cheaper: you pay ₹${Math.min(a, b).toFixed(0)} for every ₹1 of yearly profit vs ₹${Math.max(a, b).toFixed(0)}. A higher PE is only worth it if that company grows much faster.` : 'Both trade at the same PE.');
  cmp('promoter', 'Promoter / insider holding', fa.promoterPct, fb.promoterPct, 'high', v => v.toFixed(1) + '%',
    (w, a, b) => w ? `Insiders own more of ${w.name} (${Math.max(a, b).toFixed(1)}% vs ${Math.min(a, b).toFixed(1)}%), so the people running it have more of their own money at stake. Some great companies, like many banks, have no promoter at all.` : 'Same insider stake.');
  const risk = x => { const v = volatility(x.closes || []), dd = x.closes?.length ? maxDrawdown(x.closes) : null; return v == null ? null : r1(v + Math.abs(dd || 0) / 2 + (x.f?.debtToEquity > 1.5 && !x.f?.lender ? 8 : 0)); };
  const ra = risk(A), rb = risk(B);
  cmp('risk', 'Business and price risk', ra, rb, 'low', v => v.toFixed(0) + ' / 100',
    (w) => { const o = w === A ? B : A; const vw = volatility(w.closes), vo = volatility(o.closes);
      return `${w.name} has been the steadier stock: its price swings about ${Math.round(vw)}% a year vs ${Math.round(vo)}% for ${o.name}, with a smaller worst fall over the past year (${maxDrawdown(w.closes).toFixed(0)}% vs ${maxDrawdown(o.closes).toFixed(0)}%). The score blends swings, worst fall and heavy debt; lower is safer.`; });
  cmp('momentum', 'Price momentum (our signal)', A.signal?.score, B.signal?.score, 'high', v => (v > 0 ? '+' : '') + v,
    (w, a, b) => w ? `${w.name} has the stronger trend right now on our technical score (${Math.max(a, b)} vs ${Math.min(a, b)}).` : 'Same technical score.');

  const wins = { a: cats.filter(c => c.winner === 'a').length, b: cats.filter(c => c.winner === 'b').length };
  const leader = wins.a === wins.b ? null : wins.a > wins.b ? A : B;
  const verdict = leader ? `${leader.name} wins ${Math.max(wins.a, wins.b)} of ${cats.filter(c => c.winner).length} rounds.` : `It's a draw: ${wins.a} rounds each.`;
  const crossSector = A.sector !== B.sector ? `These two are in different sectors (${A.sector} vs ${B.sector}), so some rounds compare unlike businesses. Comparing within a sector is more meaningful.` : null;
  return { a: { sym: A.sym, name: A.name, sector: A.sector, price: A.price }, b: { sym: B.sym, name: B.name, sector: B.sector, price: B.price }, categories: cats, wins, verdict, crossSector };
}

// ------------------------------------------------------------------------------------------
// 5. Opportunity radar
// ------------------------------------------------------------------------------------------
export function sectorMomentum(sectors, niftyCloses = []) {
  const ret = (c, n) => c.length > n ? pct(c.at(-1), c.at(-1 - n)) : null;
  const n1m = ret(niftyCloses, 21);
  return sectors.filter(s => s.closes?.length > 25).map(s => {
    const c = s.closes, w = ret(c, 5), m = ret(c, 21), q = ret(c, 63), ma20 = sma(c, 20).at(-1);
    const accelerating = m != null && q != null && m > q / 3;
    const vsN = m != null && n1m != null ? m - n1m : null;
    const gaining = w > 0 && m > 0 && c.at(-1) > ma20 && accelerating && (vsN == null || vsN > 0);
    const vsNifty = m != null && n1m != null ? m - n1m : null;
    return { name: s.name, week: r1(w), month: r1(m), quarter: r1(q), vsNifty: r1(vsNifty), aboveMa20: c.at(-1) > ma20, gaining,
      note: gaining ? `Up ${sgn(m)} in a month${vsNifty != null ? ` (${sgn(vsNifty)} vs Nifty)` : ''}, above its 20-day average and speeding up compared with the last 3 months.`
        : m < 0 && w < 0 ? `Falling: ${sgn(m)} in a month.` : `Mixed: ${sgn(w ?? 0)} this week, ${sgn(m ?? 0)} this month.` };
  }).sort((a, b) => (b.vsNifty ?? -99) - (a.vsNifty ?? -99));
}

const MILESTONE_ORDER = ['200-day average', '52-week high', 'Results due', '52-week low', 'Analyst target'];

export function radar({ rows, bars = {}, sectors = [], niftyCloses = [], fundamentals = {}, delivery = () => null, now = Date.now() }) {
  const sectorsOut = sectorMomentum(sectors, niftyCloses);
  const improving = [], unusual = [], milestones = [];
  for (const r of rows) {
    const f = fundamentals[r.sym], s = r.signal, b = bars[r.sym];
    // Compare the latest quarter's growth with the quarter before, or with last full year if that's all we have.
    const baseP = f?.prevQProfitYoY ?? f?.profitGrowth, baseR = f?.prevQRevenueYoY ?? f?.revenueGrowth, vsQ = f?.prevQProfitYoY != null;
    if (f && f.qRevenueYoY != null && f.qProfitYoY != null && baseP != null && f.qProfitYoY > 0 && f.qProfitYoY > baseP + 2 && f.qRevenueYoY > 0 && f.qRevenueYoY >= (baseR ?? -Infinity) - 1)
      improving.push({ sym: r.sym, name: r.name, sector: r.sector, gain: f.qProfitYoY - baseP,
        text: `Profit grew ${sgn(f.qProfitYoY)} year on year in the quarter ended ${f.latestQuarter}, faster than ${vsQ ? 'the quarter before' : 'last full year'} (${sgn(baseP)}). Sales grew ${sgn(f.qRevenueYoY)}${baseR != null ? ` (vs ${sgn(baseR)})` : ''}.` });
    const d = delivery(r.sym);
    if (d && ((d.qtyRatio != null && d.qtyRatio >= 1.8) || (d.avgPct != null && d.delivPct >= d.avgPct + 12)))
      unusual.push({ sym: r.sym, name: r.name, kind: 'delivery', size: d.qtyRatio || 1,
        text: d.avgPct != null && d.delivPct >= d.avgPct
          ? `${r1(d.delivPct)}% of traded shares were taken for delivery on ${d.date} vs ${d.avgPct}% normally${d.qtyRatio ? `, ${d.qtyRatio}x the usual number of shares` : ''}. Investors were buying to hold, not just trading.`
          : `${d.qtyRatio}x the usual number of shares were taken for delivery on ${d.date}, as trading overall jumped (delivery share ${r1(d.delivPct)}% vs ${d.avgPct}% normally).` });
    else if (s?.volRatio >= 2)
      unusual.push({ sym: r.sym, name: r.name, kind: 'volume', size: s.volRatio, text: `Trading volume is ${s.volRatio}x normal while the price moved ${sgn(r.changePct)}.` });
    if (!s) continue;
    const near = (lvl, p) => Math.abs(s.price / lvl - 1) * 100 <= p;
    if (near(s.hi52, 3)) milestones.push({ sym: r.sym, name: r.name, kind: '52-week high', text: `Within ${r1(pct(s.hi52, s.price))}% of its 52-week high of ₹${s.hi52}. A close above it is a breakout.` });
    else if (near(s.lo52, 4)) milestones.push({ sym: r.sym, name: r.name, kind: '52-week low', text: `Within ${r1(pct(s.price, s.lo52))}% of its 52-week low of ₹${s.lo52}. Watch whether it holds.` });
    if (b?.close?.length > 205) {
      const m200 = sma(b.close, 200), c = b.close, n = c.length;
      const above = i => c[i] > m200[i];
      if (above(n - 1) !== above(n - 6)) milestones.push({ sym: r.sym, name: r.name, kind: '200-day average', text: `Crossed ${above(n - 1) ? 'above' : 'below'} its 200-day average (₹${r2(m200[n - 1])}) in the last week, often the line between long-term uptrend and downtrend.` });
      else if (near(m200[n - 1], 1.5)) milestones.push({ sym: r.sym, name: r.name, kind: '200-day average', text: `Sitting right at its 200-day average (₹${r2(m200[n - 1])}). A decisive move either side matters.` });
    }
    if (f?.nextResults && f.nextResults > now && f.nextResults - now < 10 * 86400e3)
      milestones.push({ sym: r.sym, name: r.name, kind: 'Results due', text: `Quarterly results expected around ${new Date(f.nextResults).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}.` });
    if (f?.analystTarget && f.analystCount >= 5 && s.price >= f.analystTarget * 0.98)
      milestones.push({ sym: r.sym, name: r.name, kind: 'Analyst target', text: `Trading at or above the average analyst target of ₹${r2(f.analystTarget)} (${f.analystCount} analysts). Upgrades or downgrades often follow.` });
  }
  return {
    sectors: sectorsOut,
    improving: improving.sort((a, b) => b.gain - a.gain).slice(0, 10),
    unusual: unusual.sort((a, b) => b.size - a.size).slice(0, 10),
    milestones: milestones.sort((a, b) => MILESTONE_ORDER.indexOf(a.kind) - MILESTONE_ORDER.indexOf(b.kind))
      .filter((m, i, all) => all.slice(0, i).filter(x => x.kind === m.kind).length < 4).slice(0, 12),
  };
}

// ------------------------------------------------------------------------------------------
// 3. Portfolio risk intelligence
// ------------------------------------------------------------------------------------------
function correlation(x, y) {
  const n = Math.min(x.length, y.length); if (n < 30) return null;
  const a = x.slice(-n), b = y.slice(-n), ma = avg(a), mb = avg(b);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : null;
}

// Align a stock's closes to the benchmark's dates.
function alignTo(times, bars) {
  const m = new Map(bars.time.map((t, i) => [Math.floor(t / 864e5), bars.close[i]]));
  let last = null;
  return times.map(t => { const v = m.get(Math.floor(t / 864e5)); if (v != null) last = v; return last; });
}

export function portfolioRisk(holdings, { rows, bars, fundamentals = {}, nifty }) {
  const bySym = Object.fromEntries(rows.map(r => [r.sym, r]));
  const pos = holdings.map(h => ({ ...h, row: bySym[h.sym] })).filter(h => h.row && h.qty > 0);
  const unknown = holdings.filter(h => !bySym[h.sym]).map(h => h.sym);
  if (!pos.length) return { error: 'Add at least one Nifty 50 stock with a quantity.', unknown };

  pos.forEach(p => { p.value = p.qty * p.row.price; p.cost = p.avgPrice > 0 ? p.qty * p.avgPrice : null; });
  const total = pos.reduce((a, p) => a + p.value, 0);
  const costed = pos.filter(p => p.cost != null);
  const cost = costed.length ? costed.reduce((a, p) => a + p.cost, 0) : null, costedValue = costed.reduce((a, p) => a + p.value, 0);
  pos.forEach(p => { p.weight = p.value / total; });
  const flags = [];

  // Concentration
  const top = [...pos].sort((a, b) => b.weight - a.weight)[0];
  const effN = 1 / pos.reduce((a, p) => a + p.weight ** 2, 0);
  if (top.weight > 0.25) flags.push({ level: top.weight > 0.4 ? 'high' : 'medium', title: 'One stock dominates', text: `${top.row.name} is ${Math.round(top.weight * 100)}% of your portfolio. A single bad result there would hurt the whole portfolio.` });
  if (effN < 5) flags.push({ level: effN < 3 ? 'high' : 'medium', title: 'Concentration risk', text: `Your money behaves like ${effN.toFixed(1)} equal-sized stocks. Spreading across 8 to 10 or more cuts the damage any one stock can do.` });

  // Sectors
  const secW = {};
  pos.forEach(p => { secW[p.row.sector] = (secW[p.row.sector] || 0) + p.weight; });
  const sectors = Object.entries(secW).map(([name, w]) => ({ name, weight: r1(w * 100) })).sort((a, b) => b.weight - a.weight);
  if (sectors[0].weight > 40) flags.push({ level: sectors[0].weight > 60 ? 'high' : 'medium', title: 'Too much in one sector', text: `${sectors[0].weight}% is in ${sectors[0].name}. A policy change or downturn in that one industry would hit most of your money at once.` });
  const finW = (secW.Banks || 0) + (secW.Financials || 0);
  if (finW > 0.45 && !(sectors[0].name === 'Banks' || sectors[0].name === 'Financials') ) flags.push({ level: 'medium', title: 'Heavy on lenders', text: `${Math.round(finW * 100)}% is in banks and finance companies, which tend to rise and fall together with interest rates and credit cycles.` });

  // Similar businesses: same sector or prices that move together
  const ret = {};
  const nt = nifty?.time || [];
  pos.forEach(p => { const b = bars[p.sym]; if (b) ret[p.sym] = dailyReturns(nt.length ? alignTo(nt, b).map((v, i, a) => v ?? a.find(x => x != null)) : b.close).slice(-250); });
  const pairs = [];
  for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
    const a = pos[i], b = pos[j], c = ret[a.sym] && ret[b.sym] ? correlation(ret[a.sym], ret[b.sym]) : null;
    if (a.row.sector === b.row.sector || (c != null && c >= 0.55))
      pairs.push({ a: a.row.name, b: b.row.name, sameSector: a.row.sector === b.row.sector, correlation: r2(c),
        text: a.row.sector === b.row.sector ? `Both are ${a.row.sector} businesses${c != null && c >= 0.3 ? `, and their prices tend to move together (correlation ${r2(c)})` : ''}.` : `Different sectors, but their prices have moved closely together over the past year (correlation ${r2(c)}, where 1 means always in step).` });
  }
  pairs.sort((x, y) => (y.correlation ?? 0) - (x.correlation ?? 0));
  if (pairs.length >= 2) flags.push({ level: 'medium', title: 'Overlapping holdings', text: `${pairs.length} pairs of your stocks are similar businesses or move together, so you are less diversified than the number of stocks suggests.` });

  // Debt
  const debtHeavy = pos.filter(p => { const f = fundamentals[p.sym]; return f && !f.lender && f.debtToEquity != null && f.debtToEquity > 1; })
    .map(p => ({ name: p.row.name, debtToEquity: fundamentals[p.sym].debtToEquity, weight: r1(p.weight * 100) }));
  const debtW = debtHeavy.reduce((a, d) => a + d.weight, 0);
  const debtKnown = pos.filter(p => fundamentals[p.sym]?.debtToEquity != null || fundamentals[p.sym]?.lender).length;
  if (debtW > 20) flags.push({ level: debtW > 40 ? 'high' : 'medium', title: 'Exposure to debt-heavy companies', text: `${r1(debtW)}% of your money is in companies whose debt is more than their equity. They are more fragile when interest rates rise or sales slow.` });

  // Behaviour in market falls (uses today's weights on past prices)
  let declines = null;
  if (nt.length > 60) {
    const nc = nifty.close, port = nt.map((_, i) => pos.reduce((a, p) => { const b = bars[p.sym]; if (!b) return a; const al = (p._al ||= alignTo(nt, b)); const v = al[i] ?? al.find(x => x != null); return a + p.qty * v; }, 0));
    const nR = dailyReturns(nc), pR = dailyReturns(port);
    const worst = nR.map((r, i) => ({ r, i })).sort((a, b) => a.r - b.r).slice(0, 5);
    const worstDays = worst.map(w => ({ date: new Date(nt[w.i + 1]).toISOString().slice(0, 10), nifty: r2(w.r * 100), portfolio: r2(pR[w.i] * 100) }));
    // Nifty's deepest peak-to-trough fall in the period
    let peakI = 0, best = { dd: 0, from: 0, to: 0 };
    nc.forEach((v, i) => { if (v > nc[peakI]) peakI = i; const dd = v / nc[peakI] - 1; if (dd < best.dd) best = { dd, from: peakI, to: i }; });
    const fall = best.dd < -0.03 ? { from: new Date(nt[best.from]).toISOString().slice(0, 10), to: new Date(nt[best.to]).toISOString().slice(0, 10), nifty: r1(best.dd * 100), portfolio: r1(pct(port[best.to], port[best.from])) } : null;
    const beta = (() => { const m = avg(nR), pm = avg(pR); let cv = 0, v = 0; nR.forEach((x, i) => { cv += (x - m) * (pR[i] - pm); v += (x - m) ** 2; }); return v ? cv / v : null; })();
    const avgWorstP = avg(worstDays.map(d => d.portfolio)), avgWorstN = avg(worstDays.map(d => d.nifty));
    declines = { worstDays, fall, beta: r2(beta),
      text: `On the Nifty's 5 worst days of the past year (average ${sgn(avgWorstN)}), your current mix would have moved ${sgn(avgWorstP)}.` +
        (fall ? ` In the biggest fall (${fall.from} to ${fall.to}, Nifty ${sgn(fall.nifty)}), it would have moved ${sgn(fall.portfolio)}.` : '') +
        (beta != null ? ` Its beta is ${r2(beta)}: ${beta > 1.1 ? 'it tends to swing more than the market' : beta < 0.9 ? 'it tends to swing less than the market' : 'it moves roughly with the market'}.` : '') };
    if (beta > 1.2) flags.push({ level: 'medium', title: 'Falls harder than the market', text: `With a beta of ${r2(beta)}, your portfolio has typically dropped about ${Math.round((beta - 1) * 100)}% more than the Nifty on bad days.` });
  }

  const pts = flags.reduce((a, f) => a + (f.level === 'high' ? 2 : 1), 0);
  const grade = pts === 0 ? 'Low' : pts <= 2 ? 'Moderate' : pts <= 4 ? 'Elevated' : 'High';
  return {
    total: r2(total), cost: cost == null ? null : r2(cost), pnl: cost == null ? null : r2(costedValue - cost), pnlPct: cost ? r2(pct(costedValue, cost)) : null, pnlCoverage: `${costed.length} of ${pos.length}`,
    dayChange: r2(pos.reduce((a, p) => a + p.value * (1 - 1 / (1 + p.row.changePct / 100)), 0)),
    riskLevel: grade, flags, effectiveStocks: r1(effN), sectors,
    positions: pos.map(p => ({ sym: p.sym, name: p.row.name, sector: p.row.sector, qty: p.qty, price: p.row.price, value: r2(p.value), weight: r1(p.weight * 100), pnlPct: p.cost ? r1(pct(p.value, p.cost)) : null, debtToEquity: fundamentals[p.sym]?.debtToEquity ?? null, lender: !!fundamentals[p.sym]?.lender })),
    similar: pairs.slice(0, 8), debtHeavy, debtCoverage: `${debtKnown} of ${pos.length}`, declines, unknown,
  };
}

// ------------------------------------------------------------------------------------------
// 4. Prediction vs reality
// ------------------------------------------------------------------------------------------
/** Analyst EPS estimates vs reported EPS, across all stocks with data. */
export function analystScorecard(rows, fundamentals) {
  const out = [];
  for (const r of rows) {
    const h = fundamentals[r.sym]?.earningsHistory;
    if (!h?.length) continue;
    const last = h.at(-1), beats = h.filter(x => x.actual >= x.estimate).length;
    out.push({ sym: r.sym, name: r.name, quarter: last.quarter, estimate: r2(last.estimate), actual: r2(last.actual), surprisePct: r1(last.surprisePct ?? pct(last.actual, last.estimate)),
      record: `${beats} of ${h.length}`, history: h.map(x => ({ ...x, estimate: r2(x.estimate), actual: r2(x.actual), surprisePct: r1(x.surprisePct) })) });
  }
  return out.sort((a, b) => Math.abs(b.surprisePct) - Math.abs(a.surprisePct));
}

/** Expectations still open: what analysts expect for this and next year, to check later. */
export function openExpectations(f) {
  return (f?.estimates || []).filter(t => /^[+0-9]+y$/.test(t.period) && (t.epsGrowth != null || t.revenueGrowth != null))
    .map(t => ({ period: t.period === '0y' ? 'This financial year' : 'Next financial year', endDate: t.endDate, epsGrowth: r1(t.epsGrowth), revenueGrowth: r1(t.revenueGrowth), analysts: t.analysts }));
}

/** Holds our own signals to account: what the model said `lag` sessions ago vs what happened since. */
export function signalTrackRecord(stocks, bars, niftyBars, lag = 20) {
  if (!niftyBars?.close?.length) return null;
  const nc = niftyBars.close, n = nc.length;
  if (n < 80 + lag) return null;
  const bench20 = nc.length > 21 + lag ? pct(nc[n - 1 - lag], nc[n - 21 - lag]) : null;
  const past = stocks.map(s => {
    const b = bars[s.sym]; if (!b || b.close.length < 80 + lag) return null;
    const cut = k => b[k].slice(0, -lag);
    const sig = scoreStock({ close: cut('close'), high: cut('high'), low: cut('low'), volume: cut('volume') }, bench20);
    if (!sig) return null;
    return { sym: s.sym, name: s.name, signal: sig, after: r2(pct(b.close.at(-1), b.close.at(-1 - lag))) };
  }).filter(Boolean);
  const { buys, sells } = rankPicks(past, 10);
  const nAfter = pct(nc.at(-1), nc.at(-1 - lag));
  const sum = (list, good) => list.length ? { avg: r2(avg(list.map(x => x.after))), hits: list.filter(good).length, count: list.length } : null;
  return {
    lag, since: niftyBars.time ? new Date(niftyBars.time[n - 1 - lag]).toISOString().slice(0, 10) : null, nifty: r2(nAfter),
    buys: { ...sum(buys, x => x.after > nAfter), list: buys.map(x => ({ sym: x.sym, name: x.name, score: x.signal.score, after: x.after })) },
    sells: { ...sum(sells, x => x.after < nAfter), list: sells.map(x => ({ sym: x.sym, name: x.name, score: x.signal.score, after: x.after })) },
  };
}

export { crore };
