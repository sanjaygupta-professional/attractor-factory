import 'dotenv/config';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../config.ts';
import type { DocumentChunk } from '../ingest/chunker.ts';

export interface EmbeddedChunk extends DocumentChunk {
  embedding: number[];
}

const genAI = new GoogleGenerativeAI(config.googleApiKey);
const embeddingModel = genAI.getGenerativeModel({ model: config.embeddingModel });

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function embedTextWithRetry(
  text: string,
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' = 'RETRIEVAL_DOCUMENT',
  retries = 3
): Promise<number[]> {
  // Truncate to ~8000 chars (~2048 tokens)
  const truncated = text.slice(0, 8000);

  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const result = await embeddingModel.embedContent({
        content: { parts: [{ text: truncated }], role: 'user' },
        taskType,
      } as any);
      return result.embedding.values;
    } catch (err) {
      if (attempt < retries - 1) {
        const backoffMs = Math.pow(2, attempt) * 1000; // 1s, 2s, 4s
        console.warn(
          `[embedder] Retry ${attempt + 1}/${retries - 1} after ${backoffMs}ms:`,
          (err as Error).message
        );
        await sleep(backoffMs);
      } else {
        throw err;
      }
    }
  }
  // Should never reach here
  return [];
}

export async function embedChunks(chunks: DocumentChunk[]): Promise<EmbeddedChunk[]> {
  const results: EmbeddedChunk[] = [];
  const batchSize = 20;
  const totalBatches = Math.ceil(chunks.length / batchSize);
  let successCount = 0;

  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize);
    const batchNum = Math.floor(i / batchSize) + 1;
    const rangeEnd = Math.min(i + batchSize, chunks.length);
    console.log(
      `[embedder] Embedding batch ${batchNum}/${totalBatches} (chunks ${i + 1}-${rangeEnd})...`
    );

    // Embed within batch sequentially to be safe (parallel risks rate limit hits)
    const embeddings: number[][] = [];
    for (const chunk of batch) {
      if (!chunk.text.trim()) {
        console.warn(`[embedder] Skipping empty chunk: ${chunk.id}`);
        embeddings.push([]);
        continue;
      }
      try {
        const embedding = await embedTextWithRetry(chunk.text, 'RETRIEVAL_DOCUMENT');
        embeddings.push(embedding);
        successCount++;
      } catch (err) {
        console.warn(`[embedder] Failed to embed chunk ${chunk.id}:`, (err as Error).message);
        embeddings.push([]); // mark as failed
      }
    }

    results.push(
      ...batch.map((chunk, j) => ({
        ...chunk,
        embedding: embeddings[j],
      }))
    );

    // Rate limit delay between batches (not after the last batch)
    if (i + batchSize < chunks.length) {
      console.log('[embedder] Waiting 2s for rate limit...');
      await sleep(2000);
    }
  }

  console.log(`[embedder] Embedded ${successCount}/${chunks.length} chunks successfully`);
  return results;
}

export async function embedQuery(query: string): Promise<number[]> {
  return embedTextWithRetry(query, 'RETRIEVAL_QUERY');
}
