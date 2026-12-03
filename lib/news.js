// Market headlines from public RSS feeds. No key needed.
export const FEEDS = [
  { name: 'Economic Times', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms' },
  { name: 'Moneycontrol', url: 'https://www.moneycontrol.com/rss/marketreports.xml' },
  { name: 'Livemint', url: 'https://www.livemint.com/rss/markets' },
];

const decode = s => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
  .trim();

const tag = (xml, t) => { const m = xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? decode(m[1]) : ''; };

export function parseRss(xml, source) {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(([item]) => {
    const link = tag(item, 'link');
    return {
      title: tag(item, 'title'),
      link: /^https?:\/\//.test(link) ? link : '',
      summary: tag(item, 'description').slice(0, 240),
      time: Date.parse(tag(item, 'pubDate')) || 0,
      source,
    };
  }).filter(n => n.title);
}

export async function fetchNews(limit = 18) {
  const all = await Promise.all(FEEDS.map(async f => {
    try {
      const res = await fetch(f.url, { headers: { 'User-Agent': 'Mozilla/5.0 market-dashboard' }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseRss(await res.text(), f.name);
    } catch (e) { console.warn(`news ${f.name}: ${e.message}`); return []; }
  }));
  const seen = new Set();
  return all.flat().sort((a, b) => b.time - a.time)
    .filter(n => { const k = n.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, limit);
}
