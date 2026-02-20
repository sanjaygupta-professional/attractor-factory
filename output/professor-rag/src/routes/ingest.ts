import { Hono } from 'hono';
import { loadAllSources } from '../ingest/loader.ts';
import { chunkDocuments } from '../ingest/chunker.ts';
import { embedChunks } from '../embed/embedder.ts';
import type { VectorStore } from '../store/index.ts';

let store: VectorStore;
let lastResult: any = null;
let isRunning = false;

export function initIngest(s: VectorStore) {
  store = s;
}

export const ingestRouter = new Hono();

ingestRouter.post('/run', async (c) => {
  if (isRunning) return c.json({ error: 'Ingestion already in progress' }, 409);

  isRunning = true;
  try {
    console.log('[ingest] Starting full ingestion...');
    const docs = await loadAllSources();
    const chunks = chunkDocuments(docs);
    const embedded = await embedChunks(chunks);
    await store.upsertAll(embedded);

    lastResult = {
      status: 'ok',
      documentsLoaded: docs.length,
      chunksCreated: chunks.length,
      chunksEmbedded: embedded.filter(c => c.embedding.length > 0).length,
      timestamp: new Date().toISOString(),
    };

    console.log('[ingest] Complete:', lastResult);
    return c.json(lastResult);
  } catch (err) {
    lastResult = {
      status: 'error',
      error: (err as Error).message,
      timestamp: new Date().toISOString(),
    };
    return c.json(lastResult, 500);
  } finally {
    isRunning = false;
  }
});

ingestRouter.get('/status', (c) => {
  if (!lastResult) return c.json({ status: 'never_run' });
  return c.json(lastResult);
});
