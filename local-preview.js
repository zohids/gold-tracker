import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import currentPrices from './api/current.js';

const app = express();
const directory = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);

// This mirrors Vercel's /api/current function without opening the local
// SQLite database, whose native driver is not needed for a browser preview.
app.get('/api/current', currentPrices);
app.use(express.static(path.join(directory, 'public')));

app.listen(port, () => console.log(`Gold Tracker preview listening on http://localhost:${port}`));
