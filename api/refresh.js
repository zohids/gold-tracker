import { fetchCurrentCbuPrices } from './current.js';

import { saveQuote, collectionDate } from '../lib/archive.js';

export default async function handler(request, response) {
  if (!process.env.CRON_SECRET || request.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return response.status(401).json({ error: 'Unauthorized' });
  }

  const date = collectionDate();
  let quote;
  try {
    quote = await fetchCurrentCbuPrices();
  } catch (error) {
    console.error('CBU collection failed', error);
  }
  try {
    await saveQuote(quote, date);
  } catch (error) {
    console.error('Archive failed', error);
    return response.status(500).json({ ok: false, error: 'Archive failed' });
  }
  return response.status(quote ? 200 : 502).json({ ok: !!quote, date, sourceDate: quote?.sourceDate });
}
