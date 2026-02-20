import { Hono } from 'hono';
import type { Retriever } from '../retrieve/retriever.ts';
import type { Generator } from '../generate/generator.ts';
import type { VectorStore } from '../store/index.ts';
import type { GenerationMode } from '../generate/generator.ts';

// These will be set during server init
let retriever: Retriever;
let generator: Generator;
let store: VectorStore;

export function initApi(r: Retriever, g: Generator, s: VectorStore) {
  retriever = r;
  generator = g;
  store = s;
}

export const apiRouter = new Hono();

apiRouter.get('/health', async (c) => {
  const docCount = await store.count();
  return c.json({ status: 'ok', storeType: store.storeType, docCount });
});

apiRouter.post('/retrieve', async (c) => {
  const body = await c.req.json();
  const { query, topK, filter } = body;
  if (!query) return c.json({ error: 'query is required' }, 400);

  const context = await retriever.retrieve({ query, topK, filter });
  return c.json(context);
});

apiRouter.get('/retrieve', async (c) => {
  const query = c.req.query('q');
  if (!query) return c.json({ error: 'q parameter is required' }, 400);
  const topK = parseInt(c.req.query('topK') ?? '8');
  const sessionStr = c.req.query('session');
  const filter = sessionStr ? { sessionNumber: parseInt(sessionStr) } : undefined;

  const context = await retriever.retrieve({ query, topK, filter });
  return c.json(context);
});

apiRouter.post('/ask', async (c) => {
  const body = await c.req.json();
  const { query, mode = 'explain', filter } = body;
  if (!query) return c.json({ error: 'query is required' }, 400);

  const validModes = ['explain', 'teaching-plan', 'quiz-questions', 'connect', 'research-angle'];
  if (!validModes.includes(mode)) {
    return c.json({ error: `Invalid mode. Valid: ${validModes.join(', ')}` }, 400);
  }

  // Retrieve then generate
  const context = await retriever.retrieve({ query, filter });
  const response = await generator.generate({ context, mode: mode as GenerationMode });
  return c.json(response);
});

apiRouter.post('/generate', async (c) => {
  const body = await c.req.json();
  const { context, mode = 'explain' } = body;
  if (!context) return c.json({ error: 'context is required' }, 400);

  const response = await generator.generate({ context, mode: mode as GenerationMode });
  return c.json(response);
});
