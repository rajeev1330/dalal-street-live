// AI features (stock tutor, annual report reader) powered by the Claude API.
// Needs ANTHROPIC_API_KEY. Without it the tutor falls back to a built-in glossary that still
// uses the company's real numbers, and the report reader explains how to switch it on.
const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
let clientPromise = null;

async function client() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  clientPromise ||= import('@anthropic-ai/sdk').then(m => new m.default()).catch(e => { console.warn('Claude SDK not installed:', e.message); clientPromise = null; return null; });
  return clientPromise;
}
export const aiConfigured = () => !!process.env.ANTHROPIC_API_KEY;

// Ask Claude to fall back to another model on a safety decline instead of failing the request.
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

const SEBI = 'You are not a SEBI-registered investment adviser. Never tell the user to buy, sell or hold a specific stock, and never give price targets of your own. Explain, teach and point out what to check.';

const TUTOR_SYSTEM = `You are the stock market tutor on Nifty Vibes, an Indian stock market website for beginners.
Answer in plain, friendly English a first-time investor understands. Explain any jargon the first time you use it, with an everyday analogy when it helps.
When company data is provided, ground the answer in those actual numbers: quote them with their period (for example "FY ending 2025-03-31" or "quarter ended 2025-09-30") and do the arithmetic for the user. Amounts are in Indian rupees; express large amounts in crore (1 crore = 10,000,000).
If the data needed to answer is not in what you were given, say exactly what is missing and what the user could check (annual report, quarterly results on nseindia.com). Do not invent numbers, reasons or events.
Separate what the numbers show (facts) from possible explanations (which you must label as possibilities).
${SEBI}
Keep answers under 250 words. Use short paragraphs or a few bullet points. No headings.`;

export async function askTutor({ question, context }) {
  const c = await client();
  if (!c) return offlineTutor(question, context);
  const msg = await c.beta.messages.create({
    model: MODEL, max_tokens: 4000, ...FALLBACK,
    output_config: { effort: 'low' },
    system: TUTOR_SYSTEM,
    messages: [{ role: 'user', content: [
      { type: 'text', text: `Company and market data (from Yahoo Finance and Nifty Vibes; may be incomplete):\n${JSON.stringify(context ?? {}, null, 0)}` },
      { type: 'text', text: `Question: ${question}` },
    ] }],
  });
  if (msg.stop_reason === 'refusal') return { answer: "Sorry, I can't help with that one. Try asking about a company's numbers or a market concept.", ai: true };
  return { answer: msg.content.filter(b => b.type === 'text').map(b => b.text).join('').trim(), ai: true, model: msg.model };
}

const REPORT_PROMPT = (hasPrev) => `Read the attached ${hasPrev ? 'documents. The FIRST is the latest annual report or earnings call transcript; the SECOND is an earlier one from the same company' : 'annual report or earnings call transcript'}.
Write a beginner-friendly analysis with exactly these sections, each starting with a line "## " and the title:
## Revenue and profit
How revenue and profit changed, with the numbers and periods.
## Debt and balance sheet concerns
Borrowings, interest costs, repayments, contingent liabilities, anything that could strain finances. Say plainly if debt looks comfortable.
## What management promised
Specific targets, guidance and commitments (growth rates, margins, capacity, launches, capex, dates). Quote the commitment.
## Risks management mentioned
The main risks in management's own words.
## Promises vs results
${hasPrev ? 'Compare what management promised in the earlier document with what the latest document reports. For each promise say: delivered, partly delivered, missed or not yet due, with numbers.' : 'Where this document reports on targets set earlier (for example last year\'s guidance), compare the target with the actual result. If the document does not allow this, say so in one sentence and suggest uploading last year\'s report as the second document.'}
## Bottom line
Three short bullet points a beginner should remember.

Rules: support every number and important claim with the exact passage from the document, so the reader can check the original page. Only use what is in the documents; if a section has nothing to report, say so. Amounts in crore where the document uses crore. ${SEBI}`;

/** pdfs: [{ name, data (base64) }], latest first. Returns blocks of text with page citations. */
export async function readReport(pdfs) {
  const c = await client();
  if (!c) return { ai: false, error: 'The AI report reader needs a Claude API key on the server (ANTHROPIC_API_KEY). The site owner can add it in Render, under Environment.' };
  const content = pdfs.map((p, i) => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.data }, title: `${i === 0 ? 'Latest' : 'Earlier'}: ${p.name}`.slice(0, 200), citations: { enabled: true } }));
  content.push({ type: 'text', text: REPORT_PROMPT(pdfs.length > 1) });
  const stream = c.beta.messages.stream({ model: MODEL, max_tokens: 32000, ...FALLBACK, output_config: { effort: 'medium' }, messages: [{ role: 'user', content }] });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') return { ai: true, error: 'The document could not be analysed. Please try a different file.' };
  const blocks = msg.content.filter(b => b.type === 'text').map(b => ({
    text: b.text,
    cites: (b.citations || []).filter(x => x.type === 'page_location').map(x => ({ doc: x.document_index, title: x.document_title, from: x.start_page_number, to: Math.max(x.start_page_number, x.end_page_number - 1), quote: x.cited_text })),
  }));
  return { ai: true, model: msg.model, blocks, truncated: msg.stop_reason === 'max_tokens' };
}

// ---------------------------------------------------------------------------------------
// Offline tutor: no AI, but still answers with the company's real numbers.
// ---------------------------------------------------------------------------------------
const GLOSSARY = [
  [/\bp\/?e\b|price.?to.?earn|pe ratio/i, 'PE ratio (price to earnings) tells you how many rupees you pay for every ₹1 of the company\'s yearly profit per share. PE = share price ÷ earnings per share (EPS). A PE of 25 means you pay ₹25 for ₹1 of annual profit. High PE usually means investors expect fast growth; low PE can mean the stock is cheap or that growth is expected to be slow. Compare PE with similar companies, not across very different industries.'],
  [/\bp\/?b\b|price.?to.?book|book value/i, 'Price to book (PB) compares the share price with the company\'s net worth (assets minus debts) per share. It is most useful for banks and finance companies. A PB of 3 means the market values the company at three times its accounting net worth.'],
  [/\beps\b|earnings per share/i, 'EPS (earnings per share) is the company\'s profit divided by the number of shares. If a company earns ₹1,000 crore and has 100 crore shares, EPS is ₹10. Rising EPS over years is one of the clearest signs of a growing business.'],
  [/premium|expensive|overvalued/i, 'A stock "trades at a premium" when its valuation (usually PE) is higher than its peers or its own history. Investors pay up for faster growth, higher return on equity, strong brands, low debt or market leadership. A premium is only justified if growth delivers; if growth slows, premium stocks can fall hard.'],
  [/debt.?to.?equity|\bd\/?e\b|leverage/i, 'Debt to equity compares what a company has borrowed with what shareholders own. 0.5 means ₹50 of debt for every ₹100 of equity. Above 1 means more borrowed money than owners\' money, which raises risk when sales slow or interest rates rise. Banks are different: borrowing to lend is their business.'],
  [/promoter/i, 'Promoters are the founders or controlling owners of a company (like the Ambani family in Reliance). Promoter holding is the share of the company they own. High and stable holding shows they have skin in the game; promoters selling a lot or pledging shares can be a warning sign.'],
  [/free cash|cash flow/i, 'Cash flow is the actual money that comes in and goes out. Operating cash flow is cash from the core business; free cash flow is what is left after spending on factories, equipment and other investments. Profit can be boosted by accounting choices, but cash is much harder to fake.'],
  [/\brsi\b/i, 'RSI (relative strength index) measures how strongly a stock has been rising or falling over the last 14 days, on a 0 to 100 scale. Above 70 is "overbought" (has risen fast, may cool off); below 30 is "oversold" (has fallen fast, may bounce). It is a momentum gauge, not a verdict on the business.'],
  [/moving average|\bdma\b|200.?day|50.?day/i, 'A moving average is the average closing price over the last N days, for example 200 days. It smooths out daily noise. A price above its 200-day average is commonly read as a long-term uptrend; below it, a downtrend.'],
  [/quarterly result|q[1-4]\b|results/i, 'Quarterly results are the company\'s report card every three months: revenue (sales), expenses, and profit. The key checks: did revenue and profit grow compared with the same quarter last year (year on year), did margins improve, and did the numbers beat what analysts expected?'],
  [/\broe\b|return on equity/i, 'Return on equity (ROE) is profit as a percentage of shareholders\' money. An ROE of 20% means the company earns ₹20 a year for every ₹100 shareholders have in it. Consistently high ROE with low debt is a sign of a quality business.'],
  [/dividend/i, 'A dividend is a share of profit paid to shareholders in cash. Dividend yield is the yearly dividend divided by the share price; a 2% yield means ₹2 a year for every ₹100 invested.'],
  [/market cap/i, 'Market capitalisation is the total value of all the company\'s shares: share price × number of shares. It tells you how big the market thinks the company is.'],
];

const cr = v => v == null ? 'n/a' : '₹' + Math.round(v / 1e7).toLocaleString('en-IN') + ' crore';
const pc = v => v == null ? 'n/a' : (v > 0 ? '+' : '') + v + '%';

export function offlineTutor(question, ctx = {}) {
  const parts = [];
  const f = ctx.fundamentals, name = ctx.stock?.name;
  for (const [re, text] of GLOSSARY) if (re.test(question)) { parts.push(text); break; }
  if (f && name) {
    if (/profit|earning|declin|fell|drop|result|quarter/i.test(question) && f.quarterly?.length) {
      const q = f.quarterly.slice(-5).map(x => `${x.date}: revenue ${cr(x.revenue)}, profit ${cr(x.profit)}`).join('; ');
      parts.push(`${name}'s recent quarters: ${q}. Latest quarter vs a year ago: revenue ${pc(f.qRevenueYoY)}, profit ${pc(f.qProfitYoY)}.` +
        (f.qProfitYoY != null && f.qRevenueYoY != null ? (f.qProfitYoY < f.qRevenueYoY ? ' Profit grew slower than sales, which usually points to higher costs (raw materials, salaries, interest) or one-time charges. The quarterly results press release explains the exact reason.' : ' Profit kept pace with or beat sales growth, a sign costs are under control.') : ''));
    }
    if (/pe|premium|valu|expensive|cheap/i.test(question) && f.pe) parts.push(`${name} trades at a PE of ${f.pe}${f.pb ? ` and a price to book of ${f.pb}` : ''}. Its profit grew ${pc(f.profitCagr3 ?? f.profitGrowth)} a year${f.profitCagr3 != null ? ' over 3 years' : ' last year'} with ${f.roe != null ? `a return on equity of ${f.roe}%` : 'return on equity not available'}${f.lender ? '' : ` and debt at ${f.debtToEquity ?? 'n/a'}x equity`}.`);
    if (!parts.length || parts.length === 1 && !/profit|pe|valu/i.test(question))
      parts.push(`Quick facts on ${name}: latest yearly revenue ${cr(f.revenue)} (${pc(f.revenueGrowth)}), profit ${cr(f.profit)} (${pc(f.profitGrowth)}), PE ${f.pe ?? 'n/a'}, debt to equity ${f.lender ? 'not meaningful for a lender' : f.debtToEquity ?? 'n/a'}.`);
  }
  if (!parts.length) parts.push('I can explain terms like PE ratio, EPS, debt to equity, promoter holding, RSI, moving averages, free cash flow and quarterly results. Pick a stock above to get answers that use its real numbers.');
  return { answer: parts.join('\n\n'), ai: false, note: 'Basic mode: the full AI tutor turns on when the site owner adds a Claude API key.' };
}
