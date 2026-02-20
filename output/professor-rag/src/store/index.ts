import 'dotenv/config';
import { config } from '../config.ts';
import { FallbackStore } from './fallback.ts';
import type { EmbeddedChunk } from '../embed/embedder.ts';

export interface StoreFilter {
  sourceType?: string;
  sessionNumber?: number;
}

export interface QueryResult {
  chunk: Omit<EmbeddedChunk, 'embedding'>;
  score: number;
  rank: number;
}

export interface VectorStore {
  readonly storeType: 'chroma' | 'fallback';
  upsertAll(chunks: EmbeddedChunk[]): Promise<void>;
  query(embedding: number[], topK: number, filter?: StoreFilter): Promise<QueryResult[]>;
  count(): Promise<number>;
  reset(): Promise<void>;
}

let storeInstance: VectorStore | null = null;

export async function getStore(): Promise<VectorStore> {
  if (storeInstance) return storeInstance;

  if (config.useFallbackStore) {
    console.log('[Store] Using fallback JSON store (forced by config)');
    storeInstance = new FallbackStore();
    return storeInstance;
  }

  // Try ChromaDB if available
  try {
    const { ChromaStore } = await import('./chroma.ts');
    const store = new ChromaStore();
    await store.ping();
    console.log('[Store] ChromaDB connected');
    storeInstance = store;
    return storeInstance;
  } catch (err) {
    console.warn(
      '[Store] ChromaDB unavailable, falling back to JSON store:',
      (err as Error).message
    );
    storeInstance = new FallbackStore();
    return storeInstance;
  }
}
