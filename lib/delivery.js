// Delivery volume from NSE's daily "full bhavcopy" file: how many traded shares were
// actually taken into demat accounts (delivery) rather than squared off the same day.
// Published after market close at nsearchives.nseindia.com. Best effort: NSE may block cloud servers.
import { UA } from './yahoo.js';

const pad = n => String(n).padStart(2, '0');
const istDate = (t = Date.now()) => new Date(t + 5.5 * 3600e3);

export function parseBhavcopy(csv) {
  const lines = csv.trim().split(/\r?\n/);
  const head = lines.shift()?.split(',').map(h => h.trim().toUpperCase()) || [];
  const col = n => head.indexOf(n);
  const [S, SE, D, Q, DQ, DP] = ['SYMBOL', 'SERIES', 'DATE1', 'TTL_TRD_QNTY', 'DELIV_QTY', 'DELIV_PER'].map(col);
  if (S < 0 || DP < 0) return null;
  const out = {};
  for (const l of lines) {
    const c = l.split(',').map(x => x.trim());
    if (c[SE] !== 'EQ') continue;
    const dp = parseFloat(c[DP]), dq = parseFloat(c[DQ]);
    if (!isFinite(dp)) continue;
    out[c[S]] = { date: c[D], qty: +c[Q] || 0, delivQty: isFinite(dq) ? dq : null, delivPct: dp };
  }
  return out;
}

async function fetchDay(d) {
  const name = `sec_bhavdata_full_${pad(d.getUTCDate())}${pad(d.getUTCMonth() + 1)}${d.getUTCFullYear()}.csv`;
  const res = await fetch(`https://nsearchives.nseindia.com/products/content/${name}`, { headers: { 'User-Agent': UA, Referer: 'https://www.nseindia.com/' }, signal: AbortSignal.timeout(20000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`NSE archive HTTP ${res.status}`);
  return parseBhavcopy(await res.text());
}

export const deliveryState = { days: [], updated: 0, error: null };

/** Load up to `want` most recent trading days (newest first). Safe to call often: cached for 3 hours. */
export async function refreshDelivery(want = 12) {
  if (Date.now() - deliveryState.updated < 3 * 3600e3 && deliveryState.days.length) return deliveryState;
  const days = [];
  try {
    for (let back = 0; back < 25 && days.length < want; back++) {
      const d = istDate(Date.now() - back * 86400e3);
      if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
      const day = await fetchDay(d);
      if (day) days.push(day);
    }
    if (days.length) Object.assign(deliveryState, { days, updated: Date.now(), error: null });
    else deliveryState.error = 'No delivery files found';
  } catch (e) { deliveryState.error = e.message; deliveryState.updated = Date.now() - 2.5 * 3600e3; } // retry in ~30 min
  return deliveryState;
}

/** Today's delivery vs the stock's own recent average. Returns null if we have no data. */
export function deliveryFor(sym, days = deliveryState.days) {
  const today = days[0]?.[sym];
  if (!today) return null;
  const past = days.slice(1).map(d => d[sym]).filter(Boolean);
  const avgPct = past.length ? past.reduce((a, b) => a + b.delivPct, 0) / past.length : null;
  const avgQty = past.filter(p => p.delivQty != null).length ? past.reduce((a, b) => a + (b.delivQty || 0), 0) / past.length : null;
  return {
    date: today.date, delivPct: today.delivPct, avgPct: avgPct == null ? null : Math.round(avgPct * 10) / 10,
    qtyRatio: avgQty && today.delivQty != null ? Math.round(today.delivQty / avgQty * 100) / 100 : null, sessions: past.length,
  };
}
