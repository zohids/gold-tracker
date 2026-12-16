import { fetchCurrentCbuPrices } from './current.js';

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

function collectionDate() {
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

async function recordFailure(owner, repo, branch, reason) {
  const baseUrl = `${GITHUB_API}/repos/${owner}/${repo}/contents/${HISTORY_PATH}`;
  const existing = await fetch(`${baseUrl}?ref=${encodeURIComponent(branch)}`, { headers: githubHeaders() });
  if (!existing.ok) throw new Error(`GitHub history read returned HTTP ${existing.status}`);
  const file = await existing.json();
  const rows = new Map(JSON.parse(decodeBase64(file.content)).map((row) => [row.date, row]));
  const today = collectionDate();
  const newestDate = [...rows.keys()].sort().at(-1);
  for (let date = newestDate ? nextDate(newestDate) : today; date < today; date = nextDate(date)) {
    if (!rows.has(date)) rows.set(date, unavailableSnapshot(date, 'No collection was recorded for this date.'));
  }
  if (!rows.has(today)) rows.set(today, unavailableSnapshot(today, `Collection failed: ${reason}`));
  const nextHistory = [...rows.values()].sort((a, b) => b.date.localeCompare(a.date));
  const update = await fetch(baseUrl, {
    method: 'PUT', headers: { ...githubHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ message: `Record unavailable gold price (${today})`, content: encodeBase64(`${JSON.stringify(nextHistory, null, 2)}\n`), sha: file.sha, branch }),
  });
  if (!update.ok) throw new Error(`GitHub history write returned HTTP ${update.status}: ${await update.text()}`);
}

export default async function handler(request, response) {
  if (!process.env.CRON_SECRET || request.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return response.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const owner = required('GITHUB_OWNER');
    const repo = required('GITHUB_REPO');
    const branch = process.env.GITHUB_BRANCH || 'main';
    const baseUrl = `${GITHUB_API}/repos/${owner}/${repo}/contents/${HISTORY_PATH}`;
    const existing = await fetch(`${baseUrl}?ref=${encodeURIComponent(branch)}`, { headers: githubHeaders() });
    if (!existing.ok) throw new Error(`GitHub history read returned HTTP ${existing.status}`);
    const file = await existing.json();
    const history = JSON.parse(decodeBase64(file.content));
    const snapshot = { ...(await fetchCurrentCbuPrices()), date: collectionDate(), status: 'available' };
    const rows = new Map(history.map((row) => [row.date, row]));
    const newestDate = [...rows.keys()].sort().at(-1);
    for (let date = newestDate ? nextDate(newestDate) : snapshot.date; date < snapshot.date; date = nextDate(date)) {
      if (!rows.has(date)) rows.set(date, unavailableSnapshot(date, 'No collection was recorded for this date.'));
    }
    rows.set(snapshot.date, snapshot);
    const nextHistory = [...rows.values()].sort((a, b) => b.date.localeCompare(a.date));
    const update = await fetch(baseUrl, {
      method: 'PUT',
      headers: { ...githubHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({
        message: `Update daily gold price history (${snapshot.date})`,
        content: encodeBase64(`${JSON.stringify(nextHistory, null, 2)}\n`),
        sha: file.sha,
        branch,
      }),
    });
    if (!update.ok) throw new Error(`GitHub history write returned HTTP ${update.status}: ${await update.text()}`);
    return response.status(200).json({ ok: true, date: snapshot.date, sourceDate: snapshot.sourceDate, records: nextHistory.length });
  } catch (error) {
    try {
      const owner = required('GITHUB_OWNER');
      const repo = required('GITHUB_REPO');
      await recordFailure(owner, repo, process.env.GITHUB_BRANCH || 'main', error.message);
    } catch (saveError) {
      console.error(`Could not record failed collection: ${saveError.message}`);
    }
    return response.status(500).json({ ok: false, error: error.message });
  }
}
