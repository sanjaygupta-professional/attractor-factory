# NLSpec: Retrieval Pipeline

## Goal
Implement a retrieval pipeline that takes a professor's natural language query, embeds it, retrieves top-K relevant chunks from the vector store, applies source diversity reranking, and returns a structured context payload ready for the generator. The pipeline must support optional filters (by session, by source type) and provide transparent provenance metadata.

## Requirements

### Retrieval Request/Response Types

```typescript
// src/retrieve/retriever.ts

export interface RetrievalRequest {
  query: string                  // professor's question
  topK?: number                  // default: config.topK (8)
  filter?: {
    sourceType?: 'lecture-note' | 'slide' | 'paper' | 'assignment'
    sessionNumber?: number        // restrict to one session
  }
  diversify?: boolean            // apply diversity reranking (default: true)
}

export interface RetrievalContext {
  query: string
  results: AnnotatedResult[]
  totalRetrieved: number
  retrievalTimeMs: number
}

export interface AnnotatedResult {
  rank: number
  score: number                  // cosine similarity
  source: string                 // human-readable source label
  sourceType: string
  sessionNumber?: number
  title: string
  chunkIndex: number
  totalChunks: number
  text: string                   // chunk text (with context prefix stripped for display)
  rawText: string                // original chunk text (with prefix, for embedding context)
  citationLabel: string          // e.g., "[1] Session 3 - Transformers"
}
```

### Retriever Implementation (src/retrieve/retriever.ts)

```typescript
export class Retriever {
  constructor(private store: VectorStore) {}

  async retrieve(req: RetrievalRequest): Promise<RetrievalContext>
}

export async function createRetriever(): Promise<Retriever> {
  const store = await getStore()
  return new Retriever(store)
}
```

**retrieve() Algorithm:**

```typescript
async retrieve(req: RetrievalRequest): Promise<RetrievalContext> {
  const startTime = Date.now()
  const topK = req.topK ?? config.topK

  // Step 1: Embed the query
  const queryEmbedding = await embedQuery(req.query)

  // Step 2: Fetch more than topK to allow reranking (2x oversampling)
  const fetchK = (req.diversify !== false) ? topK * 2 : topK
  const rawResults = await this.store.query(queryEmbedding, fetchK, req.filter)

  // Step 3: Diversity reranking (MMR-lite)
  const reranked = (req.diversify !== false)
    ? diversityRerank(rawResults, topK)
    : rawResults.slice(0, topK)

  // Step 4: Annotate results
  const results = reranked.map((r, i) => annotateResult(r, i + 1))

  return {
    query: req.query,
    results,
    totalRetrieved: rawResults.length,
    retrievalTimeMs: Date.now() - startTime
  }
}
```

### Diversity Reranking (MMR-lite)

Prevents the results from being dominated by chunks from the same document or same source type:

```typescript
function diversityRerank(results: QueryResult[], topK: number): QueryResult[] {
  if (results.length <= topK) return results

  const selected: QueryResult[] = []
  const remaining = [...results]

  // Always include the top result
  selected.push(remaining.shift()!)

  while (selected.length < topK && remaining.length > 0) {
    // Score each remaining result by: relevance - redundancy_penalty
    let bestIdx = 0
    let bestScore = -Infinity

    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i]
      // Penalize if same source as already selected
      const sameSourceCount = selected.filter(
        s => s.chunk.docId === candidate.chunk.docId
      ).length
      const diversityPenalty = sameSourceCount * 0.15

      // Also penalize if same sourceType is overrepresented (>40% of selected)
      const sameTypeCount = selected.filter(
        s => s.chunk.sourceType === candidate.chunk.sourceType
      ).length
      const typePenalty = (sameTypeCount / selected.length) > 0.4 ? 0.05 : 0

      const adjustedScore = candidate.score - diversityPenalty - typePenalty
      if (adjustedScore > bestScore) {
        bestScore = adjustedScore
        bestIdx = i
      }
    }

    selected.push(remaining.splice(bestIdx, 1)[0])
  }

  return selected.map((r, i) => ({ ...r, rank: i + 1 }))
}
```

### Result Annotation

```typescript
function annotateResult(r: QueryResult, rank: number): AnnotatedResult {
  const { chunk } = r

  // Strip context prefix from display text
  const prefixRegex = /^\[Source:[^\]]+\]\n/
  const displayText = chunk.text.replace(prefixRegex, '')

  // Build citation label
  let citationLabel: string
  if (chunk.sessionNumber && chunk.sessionNumber > 0) {
    citationLabel = `[${rank}] Session ${chunk.sessionNumber} – ${chunk.title} (${chunk.sourceType})`
  } else {
    citationLabel = `[${rank}] ${chunk.title} (${chunk.sourceType})`
  }

  return {
    rank,
    score: Math.round(r.score * 1000) / 1000,  // 3 decimal places
    source: chunk.source,
    sourceType: chunk.sourceType,
    sessionNumber: chunk.sessionNumber,
    title: chunk.title,
    chunkIndex: chunk.chunkIndex,
    totalChunks: chunk.totalChunks,
    text: displayText,
    rawText: chunk.text,
    citationLabel
  }
}
```

### API Route (src/routes/api.ts) — Retrieval Endpoints

```typescript
// POST /api/retrieve
// Body: { query: string, topK?: number, filter?: object, diversify?: boolean }
// Returns: RetrievalContext JSON

router.post('/retrieve', async (c) => {
  const body = await c.req.json<RetrievalRequest>()
  if (!body.query?.trim()) {
    return c.json({ error: 'query is required' }, 400)
  }
  const retriever = app.get('retriever')  // injected at startup
  const context = await retriever.retrieve(body)
  return c.json(context)
})

// GET /api/retrieve?q=...&topK=8&session=3
// Convenience GET endpoint for simple queries

router.get('/retrieve', async (c) => {
  const query = c.req.query('q')
  const topK = parseInt(c.req.query('topK') ?? '8')
  const session = c.req.query('session')
  if (!query) return c.json({ error: 'q parameter required' }, 400)

  const req: RetrievalRequest = {
    query,
    topK,
    filter: session ? { sessionNumber: parseInt(session) } : undefined
  }
  const retriever = c.get('retriever')
  const context = await retriever.retrieve(req)
  return c.json(context)
})
```

### Retriever Singleton Management (src/index.ts)

```typescript
// At server startup:
const retriever = await createRetriever()
app.use('*', async (c, next) => {
  c.set('retriever', retriever)
  await next()
})
```

## Interface
- Input: `RetrievalRequest` with natural language query
- Output: `RetrievalContext` with annotated, ranked, diversified results
- Query embedding uses `taskType: 'RETRIEVAL_QUERY'` (different from document embedding)

## Constraints
- Minimum query length: 3 characters; reject shorter queries with 400 error
- Maximum topK: 20; clamp silently
- If the store has 0 documents, return empty results with a warning in the response
- Retrieval (embed + query) must complete in < 5 seconds under normal conditions
- Do not cache query embeddings — always re-embed for freshness
- MMR diversity penalty must not exclude the highest-scoring result (always include rank-1)

## Examples
```typescript
const context = await retriever.retrieve({
  query: "How does self-attention work in transformers?",
  topK: 6,
  filter: { sourceType: 'lecture-note' }
})

// context.results[0]:
// {
//   rank: 1,
//   score: 0.934,
//   sourceType: "lecture-note",
//   sessionNumber: 2,
//   title: "Transformer Architecture Deep Dive",
//   text: "## Self-Attention Mechanism\nSelf-attention allows each position...",
//   citationLabel: "[1] Session 2 – Transformer Architecture Deep Dive (lecture-note)"
// }

// context.results[1]:
// {
//   rank: 2,
//   score: 0.891,
//   sourceType: "paper",
//   title: "Attention Is All You Need",
//   text: "We propose a new simple network architecture, the Transformer...",
//   citationLabel: "[2] Attention Is All You Need (paper)"
// }
```
