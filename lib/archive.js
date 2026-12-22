const GITHUB_API = 'https://api.github.com';
const HISTORY_PATH = 'public/data/history.json';

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing Vercel environment variable: ${name}`);
  return value;
}

function githubHeaders() {
  return {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${required('GITHUB_TOKEN')}`,
    'x-github-api-version': '2022-11-28',
    'user-agent': 'GoldTracker-VercelCron',
  };
}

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

function decodeBase64(value) {
  return new TextDecoder().decode(Uint8Array.from(atob(value.replace(/\s/g, '')), (char) => char.charCodeAt(0)));
}

function encodeBase64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

export async function saveQuote(quote, today = collectionDate()) {
  const owner = process.env.GITHUB_OWNER || 'zohids';
  const repo = process.env.GITHUB_REPO || 'gold-tracker';
  const branch = process.env.GITHUB_BRANCH || 'main';
  const url = `${GITHUB_API}/repos/${owner}/${repo}/contents/${HISTORY_PATH}`;
  const headers = githubHeaders();
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await fetch(url + '?ref=' + encodeURIComponent(branch), { headers, signal: AbortSignal.timeout(6000) });
    if (!result.ok) throw new Error('Archive read HTTP ' + result.status);
    const file = await result.json();
    const history = JSON.parse(decodeBase64(file.content));
    const rows = new Map(history.map(row => [row.date, row]));
    const existing = rows.get(today);
    if (existing && (!quote || (existing.bars?.length && (existing.sourceDate || existing.date) >= quote.sourceDate))) return;
    const latest = [...rows.keys()].sort().at(-1);
    for (let day = latest ? nextDate(latest) : today; day < today; day = nextDate(day)) {
      rows.set(day, unavailableSnapshot(day, 'No collection was recorded for this date.'));
    }
    rows.set(today, quote ? { ...quote, date: today, status: 'available' } : unavailableSnapshot(today, 'CBU collection failed.'));
    const sorted = [...rows.values()].sort((a,b) => b.date.localeCompare(a.date));
    const update = await fetch(url, {
      method: 'PUT', headers: { ...headers, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ branch, sha: file.sha, message: 'Record gold prices ' + today,
        content: encodeBase64(JSON.stringify(sorted, null, 2) + '\n') }),
    });
    if (update.ok) return;
    if (update.status !== 409 && update.status < 500) throw new Error('Archive write HTTP ' + update.status);
  }
  throw new Error('Archive write retries exhausted');
}
