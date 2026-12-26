import 'dotenv/config';
import express, { type Express } from 'express';
import apiRouter from './routes.ts';
import { getDb } from './db.ts';

export function createApiApp(): Express {
  getDb(); // Initialize database schema on startup / cold start
  const app = express();

  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));

  // Basic security headers suitable for iframe embedding and production hosting
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', apiRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return app;
}
