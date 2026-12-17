import { readFile, writeFile } from 'node:fs/promises';
import { fetchCurrentCbuPrices } from '../api/current.js';

const HISTORY_PATH = new URL('../public/data/history.json', import.meta.url);
const TIME_ZONE = 'Asia/Tashkent';
const SOURCE_URL = 'https://cbu.uz/en/banknotes-coins/gold-bars/prices/';

function collectionDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function nextDate(date) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

function unavailableSnapshot(date, reason) {
  return {
    date,
    status: 'unavailable',
    failureReason: reason,
    bars: [],
    sourceUrl: SOURCE_URL,
    fetchedAt: new Date().toISOString(),
  };
}

const today = collectionDate();
const history = JSON.parse(await readFile(HISTORY_PATH, 'utf8'));
const rows = new Map(history.map((row) => [row.date, row]));
const newestDate = [...rows.keys()].sort().at(-1);

// If GitHub Actions itself was delayed, retain the missing calendar days as
// explicit blanks rather than making an outage look like absent history.
for (let date = newestDate ? nextDate(newestDate) : today; date < today; date = nextDate(date)) {
  if (!rows.has(date)) rows.set(date, unavailableSnapshot(date, 'No collection was recorded for this date.'));
}

try {
  const current = await fetchCurrentCbuPrices();
  rows.set(today, { ...current, date: today, status: 'available' });
  console.log(`Recorded CBU prices for ${today} (published ${current.sourceDate}).`);
} catch (error) {
  // A failed fetch still produces a commit, so the dashboard records the
  // failure even when every external recorder is unavailable.
  if (!rows.has(today)) {
    rows.set(today, unavailableSnapshot(today, `Collection failed: ${error.message}`));
  }
  console.error(`Could not fetch CBU prices for ${today}: ${error.message}`);
}

const nextHistory = [...rows.values()].sort((a, b) => b.date.localeCompare(a.date));
await writeFile(HISTORY_PATH, `${JSON.stringify(nextHistory, null, 2)}\n`);
