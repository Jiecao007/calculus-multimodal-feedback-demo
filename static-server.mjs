import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const distDir = path.join(__dirname, 'frontend', 'dist');
const apiTarget = process.env.API_TARGET || 'http://127.0.0.1:3002';

process.on('uncaughtException', (err) => {
  console.error('static uncaught exception:', err);
});

process.on('unhandledRejection', (err) => {
  console.error('static unhandled rejection:', err);
});

app.use(express.json({ limit: '1mb' }));

app.use('/api', async (req, res, next) => {
  try {
    const upstream = await fetch(`${apiTarget}${req.originalUrl}`, {
      method: req.method,
      headers: {
        'Content-Type': 'application/json',
      },
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : JSON.stringify(req.body || {}),
    });
    const text = await upstream.text();
    res.status(upstream.status);
    res.type(upstream.headers.get('content-type') || 'application/json');
    res.send(text);
  } catch {
    next();
  }
});

app.use(express.static(distDir));
app.get('*', (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'));
});

const port = process.env.FRONTEND_PORT || 5173;
app.listen(port, () => {
  console.log(`Static frontend -> http://127.0.0.1:${port}`);
});
