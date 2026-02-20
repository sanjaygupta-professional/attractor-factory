import { readFileSync } from 'fs';
import { gunzipSync } from 'zlib';
import { join } from 'path';
import type { EmbeddedChunk } from '../src/embed/embedder.ts';
import type { VectorStore, StoreFilter, QueryResult } from '../src/store/index.ts';

const STORE_PATH = join(process.cwd(), 'data/fallback-store.json.gz');

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export class VercelStore implements VectorStore {
  readonly storeType = 'fallback' as const;
  private chunks: EmbeddedChunk[] = [];

  load(): void {
    console.log('[VercelStore] Loading from', STORE_PATH);
    const compressed = readFileSync(STORE_PATH);
    const raw = gunzipSync(compressed).toString('utf-8');
    this.chunks = JSON.parse(raw);
    console.log(`[VercelStore] Loaded ${this.chunks.length} chunks`);
  }

  async query(
    embedding: number[],
    topK: number,
    filter?: StoreFilter
  ): Promise<QueryResult[]> {
    let candidates = this.chunks.filter(c => c.embedding.length > 0);

    if (filter?.sourceType) {
      candidates = candidates.filter(c => c.sourceType === filter.sourceType);
    }
    if (filter?.sessionNumber !== undefined) {
      candidates = candidates.filter(c => c.sessionNumber === filter.sessionNumber);
    }

    const scored = candidates.map(c => ({
      chunk: c,
      score: cosineSimilarity(embedding, c.embedding),
    }));

    scored.sort((a, b) => b.score - a.score);

    return scored.slice(0, topK).map((s, i) => {
      const { embedding: _emb, ...chunkWithoutEmbedding } = s.chunk;
      return {
        chunk: chunkWithoutEmbedding,
        score: s.score,
        rank: i + 1,
      };
    });
  }

  async count(): Promise<number> {
    return this.chunks.length;
  }

  // Stub methods to satisfy VectorStore interface — not used in read-only Vercel deployment
  async upsertAll(): Promise<void> {
    throw new Error('VercelStore is read-only');
  }

  async reset(): Promise<void> {
    throw new Error('VercelStore is read-only');
  }
}
