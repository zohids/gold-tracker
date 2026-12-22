import { saveQuote, collectionDate } from '../lib/archive.js';

const SOURCE_URL = 'https://cbu.uz/en/banknotes-coins/gold-bars/prices/';
const FX_URL = 'https://cbu.uz/en/arkhiv-kursov-valyut/json/USD';
const MONTHS = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function request(url, options = {}) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12_000) });
      if (response.ok || response.status < 500 || attempt === 2) return response;
      await response.body?.cancel();
    } catch (error) {
      lastError = error;
      if (attempt === 2) throw error;
    }
    await sleep(1_000 * (attempt + 1));
  }
  throw lastError || new Error('CBU request failed');
}

function text(value) {
  return value.replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ')
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/<br\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function price(value) {
  const parsed = Number(value.replace(/[^\d]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseGoldPrices(html) {
  const withoutScripts = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const pageText = text(withoutScripts);
  const update = pageText.match(/Update date:\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4}),?\s*(\d{2}:\d{2})/i);
  if (!update || !MONTHS[update[2]]) throw new Error('Could not parse the CBU update date');

  const bars = [];
  for (const [, row] of withoutScripts.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(([, cell]) => text(cell));
    const weight = cells[0]?.match(/^(5|10|20|50|100)\s*grams?$/i);
    if (!weight || cells.length < 4) continue;
    bars.push({ weight: Number(weight[1]), selling: price(cells[1]), buybackIntact: price(cells[2]), buybackDamaged: price(cells[3]) });
  }
  if (bars.length !== 5 || bars.some((bar) => !bar.selling || !bar.buybackIntact || !bar.buybackDamaged)) {
    throw new Error('Could not parse the five CBU gold bar prices');
  }

  const sourceDate = `${update[3]}-${MONTHS[update[2]]}-${update[1].padStart(2, '0')}`;
  return { sourceDate, publishedAt: `${sourceDate}T${update[4]}:00+05:00`, bars };
}

async function usdRate(sourceDate) {
  const date = new Date(`${sourceDate}T12:00:00Z`);
  for (let offset = 0; offset < 7; offset += 1) {
    const requestDate = new Date(date);
    requestDate.setUTCDate(date.getUTCDate() - offset);
    const response = await request(`${FX_URL}/USD/${requestDate.toISOString().slice(0, 10)}/`);
    if (!response.ok) continue;
    const entry = (await response.json()).find((rate) => rate.Ccy === 'USD');
    const rate = Number(entry?.Rate);
    if (rate > 0) {
      const [day, month, year] = entry.Date.split('.');
      return { rate, date: `${year}-${month}-${day}` };
    }
  }
  throw new Error('Could not find a CBU USD rate');
}

export async function fetchCurrentCbuPrices() {
  const cbuResponse = await request(SOURCE_URL, { headers: { 'user-agent': 'GoldTracker/1.0' } });
  if (!cbuResponse.ok) throw new Error(`CBU gold prices returned HTTP ${cbuResponse.status}`);
  const gold = parseGoldPrices(await cbuResponse.text());
  const usd = await usdRate(gold.sourceDate);
  return {
    date: gold.sourceDate,
    ...gold,
    usdRate: usd.rate,
    usdRateDate: usd.date,
    sourceUrl: SOURCE_URL,
    fetchedAt: new Date().toISOString(),
  };
}

export default async function handler(_request, response) {
  try {
    response.setHeader('Cache-Control', 'no-store, max-age=0');
    const quote = await fetchCurrentCbuPrices();
    if (process.env.VERCEL_ENV === 'production' && new Date().getUTCHours() >= 6 && new Date().getUTCHours() < 19) {
      try {
        const date = collectionDate();
        await saveQuote(quote, date);
        quote.date = date;
        quote.archived = true;
      } catch (error) {
        console.error('Live quote archive failed', error);
        quote.archived = false;
      }
    }
    response.status(200).json(quote);
  } catch (error) {
    response.setHeader('Cache-Control', 'no-store, max-age=0');
    response.status(502).json({ error: 'Unable to fetch current CBU prices', detail: error.message });
  }
}
