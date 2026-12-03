{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, d = 2) => v == null || isNaN(v) ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const sg = v => v == null || isNaN(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%';
const cls = v => (v >= 0 ? 'up' : 'dn');
const time = t => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' IST';
let data = null, tab = 'buy', sortK = 'score', sortDir = -1;
try { tab = localStorage.getItem('pickTab') || 'buy'; } catch (e) {}

function renderTop(d) {
  const st = d.status || {};
  $('dot').className = 'dot' + (st.open ? ' on' : '');
  $('status').textContent = st.label || '';
  $('updated').textContent = 'Updated ' + time(d.updated);
  const n = d.indices.find(i => i.key === 'nifty'), s = d.indices.find(i => i.key === 'sensex');
  if (n && !n.error) {
    const dir = n.changePct >= 0 ? 'rises' : 'falls';
    const lead = d.sectors.length ? (n.changePct >= 0 ? d.sectors.at(-1) : d.sectors[0]) : null;
    $('headline').textContent = `Nifty ${dir} ${Math.abs(n.changePct).toFixed(2)}% to ${fmt(n.price)}` + (lead ? `; ${lead.name} ${lead.changePct >= 0 ? 'leads gains' : 'leads losses'}` : '');
    $('sub').textContent = `Sensex ${s && !s.error ? fmt(s.price) + ' (' + sg(s.changePct) + ')' : 'unavailable'}. ${d.breadth.adv} of ${d.breadth.total} Nifty stocks are up today.`;
  }
  $('err').hidden = !d.error;
  $('err').textContent = d.error ? 'Data problem: ' + d.error + '. Showing the last good update.' : '';
  $('idx').innerHTML = d.indices.map(i => i.error ? '' : `<div><div class="n">${esc(i.name)}</div><div class="v">${fmt(i.price)}</div><div class="c ${cls(i.changePct)}">${i.change >= 0 ? '+' : '−'}${fmt(Math.abs(i.change))} · ${sg(i.changePct)}</div></div>`).join('');
  const b = d.breadth, pu = b.total ? b.adv / b.total * 100 : 0, pd = b.total ? b.dec / b.total * 100 : 0;
  $('breadth').innerHTML = `<span style="width:${pu}%;background:var(--up)"></span><span style="width:${pd}%;background:var(--dn);margin-left:auto"></span>`;
  $('breadthTxt').innerHTML = `<span class="up"><b>${b.adv}</b> up</span> · <span class="dn"><b>${b.dec}</b> down</span> · ${b.total - b.adv - b.dec} unchanged`;
  $('macro').innerHTML = d.macro.map(m => `<div><div class="sm mute">${esc(m.name)}</div><div class="v">${esc(m.unit)}${fmt(m.price)}</div><div class="sm ${cls(m.changePct)}">${sg(m.changePct)}</div></div>`).join('');
  const mx = Math.max(0.5, ...d.gainers.map(g => Math.abs(g.changePct)), ...d.losers.map(g => Math.abs(g.changePct)));
  const mb = (r, side) => !r ? '<div></div>' : `<div class="bar ${side}">${side === 'l' ? `<span>${esc(r.name)} ${sg(r.changePct)}</span>` : ''}<div class="b" style="width:${Math.abs(r.changePct) / mx * 40}%"></div>${side === 'r' ? `<span>${sg(r.changePct)} ${esc(r.name)}</span>` : ''}</div>`;
  const L = d.losers.filter(r => r.changePct < 0), G = d.gainers.filter(r => r.changePct > 0);
  let rows = '<div class="mv sm mute"><div style="text-align:right">Losers</div><div>Gainers</div></div>';
  for (let i = 0; i < Math.max(L.length, G.length); i++) rows += `<div class="mv">${mb(L[i], 'l')}${mb(G[i], 'r')}</div>`;
  $('movers').innerHTML = rows;
  const smx = Math.max(0.5, ...d.sectors.map(x => Math.abs(x.changePct)));
  $('sec').innerHTML = d.sectors.map(x => { const w = Math.abs(x.changePct) / smx * 70; const bar = `<div class="b" style="width:${w}%"></div>`;
    return `<div class="srow"><div>${esc(x.name)}</div>${x.changePct < 0 ? `<div class="bar l"><span>${sg(x.changePct)}</span>${bar}</div><div></div>` : `<div></div><div class="bar r">${bar}<span>${sg(x.changePct)}</span></div>`}</div>`; }).join('');
  if (d.sectors.length) { const lo = d.sectors[0], hi = d.sectors.at(-1); $('secTitle').textContent = `${hi.name} ${hi.changePct >= 0 ? 'leads' : 'falls least'} (${sg(hi.changePct)}); ${lo.name} ${lo.changePct < 0 ? 'lags' : 'gains least'} (${sg(lo.changePct)})`; }
  $('newslist').innerHTML = d.news.length ? d.news.map(n => `<article><h3>${n.link ? `<a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a>` : esc(n.title)}</h3><p>${esc(n.source)}${n.time ? ' · ' + esc(new Date(n.time).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })) : ''}</p></article>`).join('') : '<p class="mute">News feeds are not responding right now.</p>';
  drawSpark();
}

function drawSpark() {
  const s = $('spark'), n = data?.indices.find(i => i.key === 'nifty');
  if (!n?.closes?.length) { s.innerHTML = ''; return; }
  const W = s.clientWidth, H = s.clientHeight, c = n.closes, lo = Math.min(...c), hi = Math.max(...c), p = 6, padR = W < 520 ? 6 : 64;
  const x = i => p + i / (c.length - 1) * (W - p - padR), y = v => p + (hi - v) / (hi - lo || 1) * (H - 2 * p - 16);
  const pts = c.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const col = c.at(-1) >= c[0] ? 'var(--up)' : 'var(--dn)';
  const chg = (c.at(-1) / c[0] - 1) * 100;
  s.innerHTML = `<polygon points="${x(0)},${H - 16} ${pts} ${x(c.length - 1)},${H - 16}" fill="${col}" opacity=".12"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2.2" stroke-linejoin="round"/>`
    + `<circle cx="${x(c.length - 1)}" cy="${y(c.at(-1))}" r="4" fill="${col}"/>`
    + (W >= 520 ? `<text x="${W - padR + 8}" y="${y(hi) + 10}" font-size="12" fill="currentColor" opacity=".6">${fmt(hi, 0)}</text><text x="${W - padR + 8}" y="${y(lo)}" font-size="12" fill="currentColor" opacity=".6">${fmt(lo, 0)}</text>` : '')
    + `<text x="${p}" y="${H - 2}" font-size="12" fill="currentColor" opacity=".7">6 months: ${sg(chg)}</text>`;
}
const sparkObserver = new ResizeObserver(drawSpark);
sparkObserver.observe($('spark'));

function renderPicks() {
  if (!data) return;
  $('tb-buy').setAttribute('aria-selected', tab === 'buy'); $('tb-sell').setAttribute('aria-selected', tab === 'sell');
  const list = tab === 'buy' ? data.buys : data.sells;
  if (!list.length) { $('pickbox').innerHTML = `<p class="mute">No stock has a ${tab === 'buy' ? 'positive' : 'negative'} score right now.</p>`; return; }
  $('pickbox').innerHTML = list.map((r, i) => { const s = r.signal, lv = tab === 'buy' ? s.buyLevels : s.sellLevels;
    return `<details class="pick"><summary><span class="mute">${i + 1}</span><span class="nm"><b>${esc(r.name)}</b><span>${esc(r.sym)} · ${esc(r.sector)}</span></span>
      <span><span class="k">Score</span><span class="score ${cls(s.score)}">${s.score > 0 ? '+' : ''}${s.score}</span></span>
      <span><span class="k">Price ₹</span><span class="val">${fmt(r.price)}</span> <span class="sm ${cls(r.changePct)}">${sg(r.changePct)}</span></span>
      <span class="hide"><span class="k">Target ₹</span><span class="val">${fmt(lv.target)}</span></span>
      <span class="hide"><span class="k">Stop loss ₹</span><span class="val">${fmt(lv.stop)}</span></span></summary>
      <ul>${s.reasons.map(x => `<li><span class="pts ${cls(x.pts)}">${x.pts > 0 ? '+' : '−'}${Math.abs(x.pts)}</span>${esc(x.text)}</li>`).join('')}
      <li class="mute sm">Target ₹${fmt(lv.target)} · stop ₹${fmt(lv.stop)} · RSI ${fmt(s.rsi, 1)} · 1-month return ${sg(s.ret20)}</li></ul></details>`; }).join('');
}

function renderAll() {
  if (!data) return;
  const q = $('q').value.trim().toLowerCase();
  const val = (r, k) => ['ret20', 'rsi', 'score'].includes(k) ? r.signal?.[k] : r[k];
  const rows = data.stocks.filter(r => !q || (r.name + ' ' + r.sym + ' ' + r.sector).toLowerCase().includes(q))
    .sort((a, b) => { const x = val(a, sortK), y = val(b, sortK); return (typeof x === 'string' ? x.localeCompare(y) : (x ?? -1e9) - (y ?? -1e9)) * sortDir; });
  const heads = [...document.querySelectorAll('#allt th')].map(th => th.textContent.replace(/ [↑↓]$/, ''));
  document.querySelectorAll('#allt th').forEach(th => th.dataset.k === sortK ? th.setAttribute('aria-sort', sortDir > 0 ? 'ascending' : 'descending') : th.removeAttribute('aria-sort'));
  const td = (i, v, c = '') => `<td class="${c}" data-l="${esc(heads[i])}">${v}</td>`;
  $('allt').tBodies[0].innerHTML = rows.length ? rows.map(r => `<tr>${td(0, `<b>${esc(r.name)}</b> <span class="mute sm">${esc(r.sym)}</span>`)}${td(1, esc(r.sector))}${td(2, fmt(r.price), 'num')}${td(3, sg(r.changePct), 'num ' + cls(r.changePct))}${td(4, sg(r.signal?.ret20), 'num ' + cls(r.signal?.ret20))}${td(5, fmt(r.signal?.rsi, 1), 'num')}${td(6, r.signal ? (r.signal.score > 0 ? '+' : '') + r.signal.score : '—', 'num ' + cls(r.signal?.score))}</tr>`).join('')
    : `<tr><td colspan="7" class="mute">No stocks match "${esc(q)}".</td></tr>`;
}

async function load() {
  try {
    const res = await fetch('/api/snapshot', { cache: 'no-store' });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || 'HTTP ' + res.status);
    data = d; renderTop(d); renderPicks(); renderAll();
  } catch (e) {
    $('status').textContent = 'Waiting for data: ' + e.message;
    if (!data) setTimeout(load, 4000);
  }
}

$('tb-buy').addEventListener('click', () => { tab = 'buy'; try { localStorage.setItem('pickTab', tab); } catch (e) {} renderPicks(); });
$('tb-sell').addEventListener('click', () => { tab = 'sell'; try { localStorage.setItem('pickTab', tab); } catch (e) {} renderPicks(); });
$('q').addEventListener('input', renderAll);
document.querySelectorAll('#allt th').forEach(th => th.addEventListener('click', () => { const k = th.dataset.k; sortDir = sortK === k ? -sortDir : (k === 'name' || k === 'sector' ? 1 : -1); sortK = k; renderAll(); }));
load();
setInterval(load, 60000);
}
