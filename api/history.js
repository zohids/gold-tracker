import { readArchive } from '../lib/archive.js';

export default async function handler(_request, response) {
  response.setHeader('Cache-Control', 'no-store');
  try {
    const { history, etag } = await readArchive();
    response.setHeader('X-Archive-Source', etag ? 'blob' : 'seed');
    return response.status(200).json(history);
  } catch (error) {
    console.error('History read failed', error);
    return response.status(503).json({ error: 'Archive unavailable' });
  }
}
