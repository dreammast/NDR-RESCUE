import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApiApp } from './server/apiApp.ts';
import { startBackgroundWorkers } from './server/workers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = createApiApp();
  const port = Number(process.env.PORT || 3000);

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
