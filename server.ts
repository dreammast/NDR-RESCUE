import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import apiRouter from './server/routes.ts';
import { startBackgroundWorkers } from './server/workers.ts';
import { getDb } from './server/db.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  getDb(); // Initialize database schema on startup
  const app = express();
  const port = Number(process.env.PORT || 3000);

  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));

  // Basic security headers suitable for iframe embedding in AI Studio
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', apiRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distCandidates = [
    path.resolve(__dirname, 'dist'),
    path.resolve(process.cwd(), 'dist'),
  ];
  const distPath = distCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) || distCandidates[0];
  const indexHtmlPath = path.join(distPath, 'index.html');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(indexHtmlPath);
    });
  } else {
    console.error(`[dellivery-ndr-rescue] Production build missing at ${indexHtmlPath}. Run "npm run build" before starting.`);
    app.get('*', (_req, res) => {
      res.status(503).send('Production build not found. Please run "npm run build" and redeploy.');
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`[dellivery-ndr-rescue] server listening on http://localhost:${port}`);
    startBackgroundWorkers();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
