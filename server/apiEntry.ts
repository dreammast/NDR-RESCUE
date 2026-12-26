import { createApiApp } from './apiApp.ts';

// Vercel serverless function entry (bundled to api/index.js via `npm run build:api`)
const app = createApiApp();

export default app;
