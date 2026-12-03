// Smart tools: why moving, radar, battle, portfolio risk, prediction vs reality, AI tutor and report reader.
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, d = 2) => v == null || isNaN(v) ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const sg = (v, d = 2) => v == null || isNaN(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%';
const cls = v => (v >= 0 ? 'up' : 'dn');
const cr = v => v == null ? '—' : '₹' + Math.round(v / 1e7).toLocaleString('en-IN') + ' cr';
const when = t => t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '';
const loading = (el, msg = 'Loading…') => { el.innerHTML = `<p class="mute">${esc(msg)}</p>`; };
const fail = (el, e) => { el.innerHTML = `<p class="err">${esc(e.message || e)}</p>`; };
async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const d = await res.json().catch(() => ({ error: 'HTTP ' + res.status }));
  if (!res.ok) throw new Error(d.error || 'HTTP ' + res.status);
  return d;
}
let F = null; // { ai, stocks, movers }
const opts = (sel, extra = '') => extra + F.stocks.map(s => `<option value="${esc(s.sym)}"${s.sym === sel ? ' selected' : ''}>${esc(s.name)} (${esc(s.sym)})</option>`).join('');
const nameOf = sym => F?.stocks.find(s => s.sym === sym)?.name || sym;

// Tiny, safe markdown: ## headings, - bullets, **bold**, paragraphs.
function md(text) {
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  let html = '', list = false;
  for (const line of String(text).split('\n')) {
    const l = line.trim();
    if (/^[-*•] /.test(l)) { if (!list) { html += '<ul>'; list = true; } html += `<li>${inline(l.slice(2))}</li>`; continue; }
    if (list) { html += '</ul>'; list = false; }
    if (/^#{1,4} /.test(l)) html += `<h3>${inline(l.replace(/^#+ /, ''))}</h3>`;
    else if (l) html += `<p>${inline(l)}</p>`;
  }
  return html + (list ? '</ul>' : '');
}

// ---------------- Why is it moving ----------------
const BADGE = { confirmed: ['Confirmed', 'b-ok'], filing: ['Official filing', 'b-ok'], reported: ['Media report', 'b-info'], speculation: ['Unconfirmed', 'b-warn'] };
const badge = k => `<span class="badge ${BADGE[k][1]}">${BADGE[k][0]}</span>`;
const newsLi = (n, k) => `<li>${badge(k)} ${n.link ? `<a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a>` : esc(n.title)} <span class="sm mute">${esc(n.source)}${n.time ? ' · ' + esc(when(n.time)) : ''}</span></li>`;

async function why(sym) {
  const out = $('whyOut');
  loading(out, `Checking the evidence for ${nameOf(sym)}…`);
  try {
    const d = await api('/api/why/' + encodeURIComponent(sym));
    const ev = [...d.filings.map(n => newsLi(n, 'filing')), ...d.reported.map(n => newsLi(n, 'reported')), ...d.speculation.map(n => newsLi(n, 'speculation'))];
    out.innerHTML = `<div class="card"><p class="sm mute">${esc(d.sector)} · ₹${fmt(d.price)} <span class="${cls(d.changePct)}">${sg(d.changePct)}</span></p>
      <h3 class="big">${esc(d.headline)}</h3>
      <h4>What the market data shows</h4>
      <ul class="checks">${d.checks.map(c => `<li>${badge('confirmed')} <b>${esc(c.label)}.</b> ${esc(c.text)}</li>`).join('')}</ul>
      <h4>Announcements and news (last few days)</h4>
      ${ev.length ? `<ul class="checks">${ev.join('')}</ul>` : '<p class="mute">No company-specific filings or news found in the last few days.</p>'}
      ${d.gaps.length ? `<div class="note">${d.gaps.map(g => `<p>${esc(g)}</p>`).join('')}</div>` : ''}
      <p class="sm mute">“Confirmed” means exchange price, volume or filing data. “Media report” is published news we have not verified. “Unconfirmed” covers rumours, plans and opinions (words like may, likely, sources, talks). <a href="${esc(d.nseUrl)}" target="_blank" rel="noopener">Official NSE page for ${esc(d.sym)}</a>.</p></div>`;
  } catch (e) { fail(out, e); }
}
function initWhy() {
  const sel = $('whySel'), first = F.movers[0]?.sym || F.stocks[0]?.sym;
  sel.innerHTML = opts(first);
  sel.addEventListener('change', () => why(sel.value));
  $('whyChips').innerHTML = F.movers.map(m => `<button class="chip" data-sym="${esc(m.sym)}">${esc(m.name)} <span class="${cls(m.changePct)}">${sg(m.changePct)}</span></button>`).join('');
  $('whyChips').addEventListener('click', e => { const b = e.target.closest('[data-sym]'); if (b) { sel.value = b.dataset.sym; why(b.dataset.sym); } });
  // Clicking a stock anywhere in the All stocks table opens its explanation.
  $('allt')?.tBodies[0]?.addEventListener('click', e => {
    const tr = e.target.closest('tr'), sym = tr?.querySelector('.sm.mute')?.textContent?.trim();
    if (sym && F.stocks.some(s => s.sym === sym)) { sel.value = sym; why(sym); $('why').scrollIntoView({ behavior: 'smooth' }); }
  });
  if (first) why(first);
}

// ---------------- Radar ----------------
async function radar() {
  const out = $('radarOut');
  try {
    const d = await api('/api/radar');
    const box = (title, sub, items, empty) => `<div class="card"><h3>${title}</h3><p class="sm mute">${sub}</p>${items.length ? `<ul class="rlist">${items.join('')}</ul>` : `<p class="mute sm">${empty}</p>`}</div>`;
    const it = (name, tag, text, sym) => `<li>${sym ? `<button class="link" data-why="${esc(sym)}">${esc(name)}</button>` : `<b>${esc(name)}</b>`}${tag ? ` <span class="badge b-info">${esc(tag)}</span>` : ''}<br><span class="sm">${esc(text)}</span></li>`;
    const gaining = d.sectors.filter(s => s.gaining), rest = d.sectors.filter(s => !s.gaining).slice(0, Math.max(0, 4 - gaining.length));
    out.innerHTML = [
      box('Sectors gaining momentum', 'NSE sector indices: rising this week and month, above their 20-day average, and speeding up.', [...gaining.map(s => it(s.name, `${sg(s.month, 1)} 1M`, s.note)), ...rest.map(s => it(s.name, 'not yet', s.note))], 'Sector data is loading.'),
      box('Improving fundamentals', 'Latest quarter: profit growth (year on year) accelerated and sales growth held up or improved.', d.improving.map(x => it(x.name, x.sector, x.text, x.sym)), 'No stock passes this test right now, or quarterly data is still loading.'),
      box('Unusual delivery and volume', 'Delivery from NSE\'s daily file (shares bought to keep, not day-traded), or very heavy trading today.', d.unusual.map(x => it(x.name, x.kind === 'delivery' ? 'delivery' : 'volume', x.text, x.sym)), 'Nothing unusual today.'),
      box('Approaching milestones', '52-week highs and lows, the 200-day average, results dates and analyst targets.', d.milestones.map(x => it(x.name, x.kind, x.text, x.sym)), 'No stock is near a key level.'),
    ].join('');
  } catch (e) { fail(out, e); }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-why]');
  if (!b || !F) return;
  $('whySel').value = b.dataset.why; why(b.dataset.why); $('why').scrollIntoView({ behavior: 'smooth' });
});

// ---------------- Battle ----------------
async function fight() {
  const a = $('batA').value, b = $('batB').value, out = $('batOut');
  if (a === b) return fail(out, 'Pick two different stocks.');
  loading(out, 'Comparing…');
  try {
    const d = await api(`/api/battle?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`);
    const cell = (v, win) => `<td class="num${win ? ' win' : ''}">${v == null ? '<span class="mute">n/a</span>' : esc(v)}${win ? ' ✓' : ''}</td>`;
    out.innerHTML = `<div class="card"><h3 class="big">${esc(d.verdict)}</h3>${d.crossSector ? `<p class="note">${esc(d.crossSector)}</p>` : ''}
      <div class="scroll"><table class="battle"><thead><tr><th>Round</th><th class="num">${esc(d.a.name)}</th><th class="num">${esc(d.b.name)}</th><th>Why</th></tr></thead><tbody>
      ${d.categories.map(c => `<tr><td><b>${esc(c.label)}</b></td>${cell(c.a, c.winner === 'a')}${cell(c.b, c.winner === 'b')}<td class="sm">${esc(c.why)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="sm mute">Growth uses the 3-year yearly average where available, otherwise the latest year. Cash flow quality is operating cash flow as a % of net profit. Data: company filings via Yahoo Finance; “n/a” means the number isn't available for free. Winning more rounds doesn't make a stock a buy: a cheaper, slower company and a pricier, faster one can both be good investments.</p></div>`;
  } catch (e) { fail(out, e); }
}
function initBattle() {
  const pick = (s, i) => F.stocks.find(x => x.sym === s)?.sym || F.stocks[i]?.sym;
  $('batA').innerHTML = opts(pick('TCS', 0)); $('batB').innerHTML = opts(pick('INFY', 1));
  $('batGo').addEventListener('click', fight);
  fight();
}

// ---------------- Portfolio ----------------
const PF_KEY = 'nv-portfolio';
const loadPf = () => { try { return JSON.parse(localStorage.getItem(PF_KEY)) || []; } catch { return []; } };
const savePf = rows => { try { localStorage.setItem(PF_KEY, JSON.stringify(rows)); } catch {} };
function pfRow(h = {}) {
  const div = document.createElement('div'); div.className = 'pfrow';
  div.innerHTML = `<select class="sel" aria-label="Stock">${opts(h.sym, '<option value="">Choose a stock</option>')}</select>
    <input type="number" min="0" step="1" placeholder="Quantity" aria-label="Quantity" value="${h.qty || ''}">
    <input type="number" min="0" step="0.01" placeholder="Avg buy price ₹ (optional)" aria-label="Average buy price" value="${h.avgPrice || ''}">
    <button class="x" aria-label="Remove">×</button>`;
  div.querySelector('.x').addEventListener('click', () => { div.remove(); savePf(readPf()); });
  div.addEventListener('change', () => savePf(readPf()));
  $('pfRows').append(div);
}
const readPf = () => [...$('pfRows').children].map(r => { const [s, q, p] = r.querySelectorAll('select,input'); return { sym: s.value, qty: +q.value || 0, avgPrice: +p.value || 0 }; }).filter(h => h.sym);
async function checkPf() {
  const out = $('pfOut'), holdings = readPf().filter(h => h.qty > 0);
  savePf(readPf());
  if (!holdings.length) return fail(out, 'Add at least one stock with a quantity.');
  loading(out, 'Analysing your portfolio…');
  try {
    const d = await api('/api/portfolio', { holdings });
    if (d.error) return fail(out, d.error);
    const lv = { Low: 'b-ok', Moderate: 'b-info', Elevated: 'b-warn', High: 'b-bad' }[d.riskLevel];
    const flag = f => `<li><span class="badge ${f.level === 'high' ? 'b-bad' : 'b-warn'}">${f.level === 'high' ? 'High' : 'Watch'}</span> <b>${esc(f.title)}.</b> ${esc(f.text)}</li>`;
    out.innerHTML = `<div class="card">
      <div class="facts"><div><div class="sm mute">Value</div><div class="v">₹${fmt(d.total, 0)}</div></div>
        ${d.pnl != null ? `<div><div class="sm mute">Profit / loss${d.pnlCoverage.startsWith(String(d.positions.length)) ? '' : ` (${esc(d.pnlCoverage)} with buy price)`}</div><div class="v ${cls(d.pnl)}">₹${fmt(d.pnl, 0)} (${sg(d.pnlPct)})</div></div>` : ''}
        <div><div class="sm mute">Today</div><div class="v ${cls(d.dayChange)}">₹${fmt(d.dayChange, 0)}</div></div>
        <div><div class="sm mute">Risk level</div><div class="v"><span class="badge ${lv}">${esc(d.riskLevel)}</span></div></div>
        <div><div class="sm mute">Acts like</div><div class="v">${d.effectiveStocks} stocks</div></div></div>
      <h4>What to watch</h4>${d.flags.length ? `<ul class="checks">${d.flags.map(flag).join('')}</ul>` : '<p>No major risk flags: the portfolio is reasonably spread out.</p>'}
      <h4>Sector mix</h4><div class="sbars">${d.sectors.map(s => `<div><span>${esc(s.name)}</span><div class="sb"><i style="width:${s.weight}%"></i></div><b>${s.weight}%</b></div>`).join('')}</div>
      ${d.similar.length ? `<h4>Similar businesses and stocks that move together</h4><ul class="checks">${d.similar.map(p => `<li><b>${esc(p.a)}</b> and <b>${esc(p.b)}</b>: ${esc(p.text)}</li>`).join('')}</ul>` : ''}
      <h4>Debt exposure</h4><p>${d.debtHeavy.length ? `${d.debtHeavy.map(x => `${esc(x.name)} (${x.debtToEquity}x equity, ${x.weight}% of portfolio)`).join(', ')} ${d.debtHeavy.length > 1 ? 'carry' : 'carries'} more debt than equity.` : 'None of your non-financial holdings carry more debt than equity.'} <span class="sm mute">Banks and finance companies are excluded because borrowing is their business. Debt data found for ${esc(d.debtCoverage)} holdings.</span></p>
      ${d.declines ? `<h4>How this mix behaved when the market fell</h4><p>${esc(d.declines.text)}</p>
        <div class="scroll"><table><thead><tr><th>Nifty's worst days</th><th class="num">Nifty</th><th class="num">Your mix</th></tr></thead><tbody>${d.declines.worstDays.map(w => `<tr><td>${esc(w.date)}</td><td class="num dn">${sg(w.nifty)}</td><td class="num ${cls(w.portfolio)}">${sg(w.portfolio)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <h4>Holdings</h4><div class="scroll"><table class="stack"><thead><tr><th>Stock</th><th class="num">Weight</th><th class="num">Value ₹</th><th class="num">P&amp;L</th><th class="num">Debt / equity</th></tr></thead><tbody>
      ${d.positions.map(p => `<tr><td data-l="Stock"><b>${esc(p.name)}</b> <span class="sm mute">${esc(p.sector)}</span></td><td class="num" data-l="Weight">${p.weight}%</td><td class="num" data-l="Value ₹">${fmt(p.value, 0)}</td><td class="num ${cls(p.pnlPct)}" data-l="P&L">${sg(p.pnlPct, 1)}</td><td class="num" data-l="Debt / equity">${p.lender ? 'lender' : p.debtToEquity ?? '—'}</td></tr>`).join('')}</tbody></table></div>
      ${d.unknown.length ? `<p class="sm mute">Not analysed (not in the Nifty 50 list we track): ${esc(d.unknown.join(', '))}.</p>` : ''}
      <p class="sm mute">“Behaved when the market fell” applies today's holdings to the past year's prices; it shows how this mix would have done, not what you actually earned.</p></div>`;
  } catch (e) { fail(out, e); }
}
function initPf() {
  const saved = loadPf();
  (saved.length ? saved : [{}, {}, {}]).forEach(pfRow);
  $('pfAdd').addEventListener('click', () => pfRow());
  $('pfGo').addEventListener('click', checkPf);
  if (saved.some(h => h.qty > 0)) checkPf();
}

// ---------------- Prediction vs reality ----------------
async function reality() {
  const out = $('realOut');
  try {
    const d = await api('/api/reality');
    const s = d.signals;
    const track = s ? `<div class="card"><h3>Our own signals, ${s.lag} trading days later</h3>
      <p>On ${esc(s.since)}, our formula's top buy list has since returned <b class="${cls(s.buys.avg)}">${sg(s.buys.avg)}</b> on average and the sell list <b class="${cls(s.sells.avg)}">${sg(s.sells.avg)}</b>, against <b class="${cls(s.nifty)}">${sg(s.nifty)}</b> for the Nifty.
      ${s.buys.count ? `${s.buys.hits} of ${s.buys.count} buys beat the Nifty;` : ''} ${s.sells.count ? `${s.sells.hits} of ${s.sells.count} sells lagged it.` : ''}</p>
      <details><summary class="sm">See every pick</summary><div class="two">
      <ul class="checks">${s.buys.list.map(x => `<li>Buy · ${esc(x.name)} (score ${x.score > 0 ? '+' : ''}${x.score}) → <span class="${cls(x.after)}">${sg(x.after)}</span></li>`).join('')}</ul>
      <ul class="checks">${s.sells.list.map(x => `<li>Sell · ${esc(x.name)} (score ${x.score}) → <span class="${cls(x.after)}">${sg(x.after)}</span></li>`).join('')}</ul></div></details>
      <p class="sm mute">Recomputed from prices as they were then, using today's rules. One month is a short, noisy window; past results don't guarantee future ones.</p></div>` : '';
    const an = d.analysts.length ? `<div class="card"><h3>Analysts' earnings forecasts vs actual results</h3>
      <p class="sm mute">Earnings per share (EPS) analysts expected for the latest reported quarter vs what the company reported. Biggest surprises first.</p>
      <div class="scroll"><table class="stack"><thead><tr><th>Company</th><th>Quarter</th><th class="num">Expected EPS</th><th class="num">Actual EPS</th><th class="num">Gap</th><th class="num">Beat record</th></tr></thead><tbody>
      ${d.analysts.slice(0, 12).map(x => `<tr><td data-l="Company"><button class="link" data-why="${esc(x.sym)}">${esc(x.name)}</button></td><td data-l="Quarter">${esc(x.quarter)}</td><td class="num" data-l="Expected">₹${fmt(x.estimate)}</td><td class="num" data-l="Actual">₹${fmt(x.actual)}</td><td class="num ${cls(x.surprisePct)}" data-l="Gap">${x.surprisePct >= 0 ? 'Beat ' : 'Missed '}${Math.abs(x.surprisePct).toFixed(1)}%</td><td class="num" data-l="Beat record">${esc(x.record)} quarters</td></tr>`).join('')}
      </tbody></table></div></div>` : '<div class="card"><h3>Analysts\' forecasts vs results</h3><p class="mute">Analyst estimate data is still loading or isn\'t available from our free data source right now.</p></div>';
    out.innerHTML = an + track + `<div class="card"><h3>Management promises vs results</h3><p>Companies' own guidance (for example "15% revenue growth this year") lives in annual reports and earnings call transcripts, not in any free data feed. Upload last year's and this year's report to the <a href="#tutor">AI report reader</a> and it lists each promise with what was actually delivered, with page references.</p></div>`;
  } catch (e) { fail(out, e); }
}

// ---------------- Tutor ----------------
const SUGGEST = ['Why did this company\'s profit decline?', 'What is PE ratio?', 'Why is this stock trading at a premium?', 'Explain the latest quarterly result like I\'m a beginner', 'Is this company\'s debt a worry?'];
async function ask(q) {
  const out = $('tuOut'), sym = $('tuSel').value;
  if (!q) return;
  loading(out, 'Thinking…');
  try {
    const d = await api('/api/ask', { question: q, sym: sym || null });
    out.innerHTML = `<div class="card"><p class="sm mute">${esc(q)}${sym ? ` · ${esc(nameOf(sym))}` : ''}</p>${md(d.answer)}${d.note ? `<p class="sm mute">${esc(d.note)}</p>` : ''}</div>`;
  } catch (e) { fail(out, e); }
}
function initTutor() {
  $('tuSel').innerHTML = opts('INFY', '<option value="">No specific stock</option>');
  $('tuChips').innerHTML = SUGGEST.map(s => `<button class="chip" type="button">${esc(s)}</button>`).join('');
  $('tuChips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) { $('tuQ').value = b.textContent; ask(b.textContent); } });
  $('tuForm').addEventListener('submit', e => { e.preventDefault(); ask($('tuQ').value.trim()); });
  if (!F.ai) $('tuOut').innerHTML = '<p class="sm mute">Running in basic mode: answers come from a built-in guide plus the company\'s real numbers. Full AI answers switch on when the site owner adds a Claude API key.</p>';
}

// ---------------- Report reader ----------------
const toB64 = file => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no(r.error); r.readAsDataURL(file); });
async function readReport(e) {
  e.preventDefault();
  const out = $('rpOut'), files = [$('rpA').files[0], $('rpB').files[0]].filter(Boolean);
  if (!files.length) return;
  if (files.reduce((a, f) => a + f.size, 0) > 20 * 1024 * 1024) return fail(out, 'Please keep the files under 20 MB in total.');
  loading(out, 'Reading the document. Long annual reports can take a minute or two…');
  try {
    const d = await api('/api/report', { files: await Promise.all(files.map(async f => ({ name: f.name, data: await toB64(f) }))) });
    if (d.error) return fail(out, d.error);
    let n = 0;
    const html = d.blocks.map(b => {
      const refs = b.cites.map(c => { n++; return `<details class="cite"><summary>${files.length > 1 ? (c.doc === 0 ? 'Latest' : 'Earlier') + ', ' : ''}p. ${c.from}${c.to > c.from ? '–' + c.to : ''}</summary><q>${esc(c.quote)}</q></details>`; }).join('');
      return esc(b.text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>') + refs;
    }).join('');
    // Re-flow into paragraphs, headings and bullets now that citations are inline.
    const body = html.split('\n').map(l => l.trim()).filter(Boolean).map(l => /^#{1,4} /.test(l) ? `<h3>${l.replace(/^#+ /, '')}</h3>` : /^[-*•] /.test(l) ? `<p class="li">• ${l.slice(2)}</p>` : `<p>${l}</p>`).join('');
    out.innerHTML = `<div class="card report">${body}<p class="sm mute">${n} page references. Click one to see the exact passage from the document.${d.truncated ? ' The analysis was cut short because the document is very long.' : ''}</p></div>`;
  } catch (err) { fail(out, err); }
}

async function init() {
  try { F = await api('/api/features'); }
  catch { return setTimeout(init, 5000); }
  initWhy(); initBattle(); initPf(); initTutor();
  $('rpForm').addEventListener('submit', readReport);
  radar(); reality();
  setInterval(radar, 5 * 60e3);
}
init();
}
