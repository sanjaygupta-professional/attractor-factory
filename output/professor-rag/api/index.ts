import 'dotenv/config';
import { Hono } from 'hono';
import { handle } from '@hono/node-server/vercel';
import { cors } from 'hono/cors';
import { VercelStore } from './vercel-store.ts';
import { Retriever } from '../src/retrieve/retriever.ts';
import { Generator } from '../src/generate/generator.ts';
import type { GenerationMode } from '../src/generate/generator.ts';

// Module-scoped singletons — persist across warm invocations
let store: VercelStore;
let retriever: Retriever;
let generator: Generator;
let _initPromise: Promise<void> | null = null;

function doInit(): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      store = new VercelStore();
      store.load();
      retriever = new Retriever(store);
      generator = new Generator();
      console.log('[init] Vercel RAG server ready');
      resolve();
    } catch (err) {
      reject(err);
    }
  });
}

function ensureInit(): Promise<void> {
  if (!_initPromise) {
    _initPromise = doInit();
  }
  return _initPromise;
}

const app = new Hono();

app.use('*', cors({ origin: '*' }));

app.get('/api/health', async (c) => {
  await ensureInit();
  const docCount = await store.count();
  return c.json({ status: 'ok', storeType: store.storeType, docCount });
});

app.post('/api/retrieve', async (c) => {
  await ensureInit();
  const body = await c.req.json();
  const { query, topK, filter } = body;
  if (!query) return c.json({ error: 'query is required' }, 400);

  const context = await retriever.retrieve({ query, topK, filter });
  return c.json(context);
});

app.get('/api/retrieve', async (c) => {
  await ensureInit();
  const query = c.req.query('q');
  if (!query) return c.json({ error: 'q parameter is required' }, 400);
  const topK = parseInt(c.req.query('topK') ?? '8');
  const sessionStr = c.req.query('session');
  const filter = sessionStr ? { sessionNumber: parseInt(sessionStr) } : undefined;

  const context = await retriever.retrieve({ query, topK, filter });
  return c.json(context);
});

app.post('/api/ask', async (c) => {
  await ensureInit();
  const body = await c.req.json();
  const { query, mode = 'explain', filter } = body;
  if (!query) return c.json({ error: 'query is required' }, 400);

  const validModes = ['explain', 'teaching-plan', 'quiz-questions', 'connect', 'research-angle'];
  if (!validModes.includes(mode)) {
    return c.json({ error: `Invalid mode. Valid: ${validModes.join(', ')}` }, 400);
  }

  const context = await retriever.retrieve({ query, filter });
  const response = await generator.generate({ context, mode: mode as GenerationMode });
  return c.json(response);
});

app.post('/api/generate', async (c) => {
  await ensureInit();
  const body = await c.req.json();
  const { context, mode = 'explain' } = body;
  if (!context) return c.json({ error: 'context is required' }, 400);

  const response = await generator.generate({ context, mode: mode as GenerationMode });
  return c.json(response);
});

app.onError((err, c) => {
  console.error('Unhandled error:', err);
  return c.json({ error: err.message }, 500);
});

export default handle(app);
