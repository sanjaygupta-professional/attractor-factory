import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
import { config } from './config.ts';
import { getStore } from './store/index.ts';
import { Retriever } from './retrieve/retriever.ts';
import { Generator } from './generate/generator.ts';
import { apiRouter, initApi } from './routes/api.ts';
import { ingestRouter, initIngest } from './routes/ingest.ts';

const app = new Hono();

// Static files
app.use('/public/*', serveStatic({ root: './src' }));

// Root redirect
app.get('/', (c) => c.redirect('/public/index.html'));

// Error handler
app.onError((err, c) => {
  console.error('Unhandled error:', err);
  return c.json({ error: err.message }, 500);
});

// Initialize components
async function init() {
  console.log('[init] Starting DBA Gen AI Professor...');

  const store = await getStore();
  const docCount = await store.count();
  console.log(`[init] Store: ${store.storeType}, documents: ${docCount}`);

  const retriever = new Retriever(store);
  const generator = new Generator();

  initApi(retriever, generator, store);
  initIngest(store);

  app.route('/api', apiRouter);
  app.route('/ingest', ingestRouter);

  console.log(`[init] DBA Gen AI Professor running on http://localhost:${config.port}`);
}

init().catch(err => {
  console.error('[init] Failed to start:', err);
  process.exit(1);
});

export default {
  port: config.port,
  fetch: app.fetch,
};
