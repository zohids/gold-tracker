import { weekend, samePrices } from '../public/weekend.js';
import { get, head, put } from '@vercel/blob';
import seed from '../public/data/history.json' with { type: 'json' };

const path = 'gold/history.json';

export function collectionDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function nextDate(date) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

function unavailableSnapshot(date, reason) {
  return { date, status: 'unavailable', failureReason: reason, bars: [], sourceUrl: 'https://cbu.uz/en/banknotes-coins/gold-bars/prices/', fetchedAt: new Date().toISOString() };
}

export async function readArchive() {
  const result = await get(path, { access: 'private', useCache: false });
  if (!result) return { history: seed };
  if (result.statusCode !== 200) throw new Error('Unexpected archive response');
  const history = await new Response(result.stream).json();
  if (!Array.isArray(history) || !history.length) throw new Error('Invalid archive');
  return { history, etag: result.blob.etag };
}

export async function saveQuote(quote, today = collectionDate()) {
  if (process.env.VERCEL_ENV !== 'production') throw new Error('Production writes only');
  for (let attempt = 0; attempt < 3; attempt++) {
    const { history, etag } = await readArchive();
    const rows = new Map(history.map(row => [row.date, row]));
    const existing = rows.get(today);
    const source = existing?.sourceDate || existing?.date;
    const revised = quote && weekend(today) && source === quote.sourceDate &&
      quote.publishedAt >= existing.publishedAt && quote.fetchedAt > existing.fetchedAt &&
      !samePrices(existing, quote);
    const keepToday = existing && (!quote || (existing.bars?.length && source >= quote.sourceDate && !revised));
    const latest = [...rows.keys()].sort().at(-1);
    for (let day = latest ? nextDate(latest) : today; day < today; day = nextDate(day)) {
      rows.set(day, unavailableSnapshot(day, 'No collection was recorded for this date.'));
    }
    // A weekend fetch can still contain Friday's dated CBU publication.
    const recover = quote && quote.sourceDate < today && rows.get(quote.sourceDate)?.status === 'unavailable';
    if (etag && keepToday && !recover) return;
    if (recover) rows.set(quote.sourceDate, { ...quote, date: quote.sourceDate, status: 'available', recoveredFromPublication: true });
    if (!keepToday) rows.set(today, quote ? { ...quote, date: today, status: 'available' } : unavailableSnapshot(today, 'CBU collection failed.'));
    const sorted = [...rows.values()].sort((a,b) => b.date.localeCompare(a.date));
    try {
      // GET returns an HTTP entity tag. Use the storage API's version for
      // conditional writes only after verifying it identifies the same data.
      const version = etag ? (await head(path)).etag : undefined;
      const normalize = tag => tag?.replace(/^W\//, '').replaceAll('"', '');
      if (etag && normalize(version) !== normalize(etag)) {
        const fresh = await readArchive();
        if (JSON.stringify(fresh.history) !== JSON.stringify(history)) continue;
      }
      await put(path, JSON.stringify(sorted), {
        access: 'private', contentType: 'application/json', addRandomSuffix: false,
        allowOverwrite: Boolean(etag), ifMatch: version,
      });
      return;
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  throw new Error('Archive changed during all write attempts');
}
