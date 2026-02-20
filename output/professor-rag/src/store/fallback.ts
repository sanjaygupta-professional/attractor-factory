import 'dotenv/config';
import { writeFile, readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';
import type { EmbeddedChunk } from '../embed/embedder.ts';
import type { VectorStore, StoreFilter, QueryResult } from './index.ts';

const STORE_PATH = join(process.cwd(), 'data/fallback-store.json');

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

export class FallbackStore implements VectorStore {
  readonly storeType = 'fallback' as const;
  private chunks: EmbeddedChunk[] = [];
  private initPromise: Promise<void>;

  constructor() {
    this.initPromise = this.loadFromDisk();
  }

  private async loadFromDisk(): Promise<void> {
    if (existsSync(STORE_PATH)) {
      try {
        const raw = await readFile(STORE_PATH, 'utf-8');
        this.chunks = JSON.parse(raw);
        console.log(`[FallbackStore] Loaded ${this.chunks.length} chunks from disk`);
      } catch (err) {
        console.warn('[FallbackStore] Could not load from disk:', (err as Error).message);
        this.chunks = [];
      }
    } else {
      console.log('[FallbackStore] No existing store found, starting fresh');
      this.chunks = [];
    }
  }

  private async saveToDisk(): Promise<void> {
    await writeFile(STORE_PATH, JSON.stringify(this.chunks), 'utf-8');
  }

  async upsertAll(chunks: EmbeddedChunk[]): Promise<void> {
    await this.initPromise;
    const map = new Map(this.chunks.map(c => [c.id, c]));
    let added = 0;
    let skipped = 0;
    for (const chunk of chunks) {
      if (chunk.embedding.length > 0) {
        map.set(chunk.id, chunk);
        added++;
      } else {
        skipped++;
      }
    }
    if (skipped > 0) {
      console.warn(`[FallbackStore] Skipped ${skipped} chunks with no embedding`);
    }
    this.chunks = Array.from(map.values());
    await this.saveToDisk();
    console.log(`[FallbackStore] Upserted ${added} chunks, total: ${this.chunks.length}`);
  }

  async query(
    embedding: number[],
    topK: number,
    filter?: StoreFilter
  ): Promise<QueryResult[]> {
    await this.initPromise;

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
    await this.initPromise;
    return this.chunks.length;
  }

  async reset(): Promise<void> {
    await this.initPromise;
    this.chunks = [];
    if (existsSync(STORE_PATH)) {
      await writeFile(STORE_PATH, '[]', 'utf-8');
    }
    console.log('[FallbackStore] Store reset');
  }
}
