import { config } from '../config.ts';
import { embedQuery } from '../embed/embedder.ts';
import type { VectorStore, QueryResult, StoreFilter } from '../store/index.ts';

export interface RetrievalRequest {
  query: string;
  topK?: number;
  filter?: StoreFilter;
}

export interface RetrievalContext {
  query: string;
  results: AnnotatedResult[];
  totalFound: number;
}

export interface AnnotatedResult extends QueryResult {
  citationLabel: string;  // e.g. "[1]"
  displayText: string;    // chunk text without the [Source: ...] prefix
}

export class Retriever {
  constructor(private store: VectorStore) {}

  async retrieve(request: RetrievalRequest): Promise<RetrievalContext> {
    const topK = request.topK ?? config.topK;
    // Over-sample 2x for diversity reranking
    const oversample = topK * 2;

    const queryEmbedding = await embedQuery(request.query);
    const raw = await this.store.query(queryEmbedding, oversample, request.filter);

    // MMR-lite diversity reranking
    const reranked = this.diversityRerank(raw, topK);

    const results: AnnotatedResult[] = reranked.map((r, i) => ({
      ...r,
      rank: i + 1,
      citationLabel: `[${i + 1}]`,
      displayText: this.stripContextPrefix(r.chunk.text),
    }));

    return { query: request.query, results, totalFound: raw.length };
  }

  private diversityRerank(results: QueryResult[], topK: number): QueryResult[] {
    if (results.length <= topK) return results;

    const selected: QueryResult[] = [];
    const remaining = [...results];

    // Always pick the highest-scored result first
    if (remaining.length > 0) {
      selected.push(remaining.shift()!);
    }

    while (selected.length < topK && remaining.length > 0) {
      // Penalize results from same document or overrepresented sourceType
      const sourceTypeCounts: Record<string, number> = {};
      const docIdCounts: Record<string, number> = {};
      for (const s of selected) {
        sourceTypeCounts[s.chunk.sourceType] = (sourceTypeCounts[s.chunk.sourceType] || 0) + 1;
        docIdCounts[s.chunk.docId] = (docIdCounts[s.chunk.docId] || 0) + 1;
      }

      let bestIdx = 0;
      let bestScore = -Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const r = remaining[i];
        let score = r.score;
        // Penalize same doc
        if (docIdCounts[r.chunk.docId]) score *= 0.7;
        // Penalize overrepresented source type
        if ((sourceTypeCounts[r.chunk.sourceType] || 0) >= 3) score *= 0.85;

        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }

      selected.push(remaining.splice(bestIdx, 1)[0]);
    }

    return selected;
  }

  private stripContextPrefix(text: string): string {
    // Remove "[Source: ...]\n" prefix if present
    return text.replace(/^\[Source:.*?\]\n/, '');
  }
}
