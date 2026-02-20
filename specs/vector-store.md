# NLSpec: Vector Store

## Goal
Implement a vector store layer with two backends: ChromaDB (primary) and a JSON-based cosine similarity store (fallback). Both backends must expose an identical TypeScript interface so the rest of the application is agnostic to which is active. The store factory auto-detects ChromaDB availability at startup and falls back transparently.

## Requirements

### Store Interface

```typescript
// src/store/index.ts

export interface VectorStore {
  /** Insert or update chunks (idempotent by chunk.id) */
  upsertAll(chunks: EmbeddedChunk[]): Promise<void>

  /** Query top-K nearest neighbors by vector similarity */
  query(embedding: number[], topK: number, filter?: StoreFilter): Promise<QueryResult[]>

  /** Get total document count in store */
  count(): Promise<number>

  /** Delete all documents (for re-ingestion) */
  reset(): Promise<void>

  /** Human-readable store type name */
  readonly storeType: 'chroma' | 'fallback'
}

export interface StoreFilter {
  sourceType?: string           // filter by 'lecture-note' | 'slide' | 'paper' | 'assignment'
  sessionNumber?: number        // filter to a specific session
}

export interface QueryResult {
  chunk: Omit<EmbeddedChunk, 'embedding'>  // strip embedding from results (large)
  score: number                             // cosine similarity [0, 1]
  rank: number                              // 1-based rank in result set
}

/** Factory: returns ChromaDB store or fallback based on config and availability */
export async function getStore(): Promise<VectorStore>
```

### Store Factory (src/store/index.ts)

```typescript
export async function getStore(): Promise<VectorStore> {
  if (config.useFallbackStore) {
    console.log('[Store] Using fallback JSON store (forced by config)')
    return new FallbackStore()
  }

  try {
    const store = new ChromaStore()
    await store.ping()  // test connectivity
    console.log('[Store] ChromaDB connected at', config.chromaUrl)
    return store
  } catch (err) {
    console.warn('[Store] ChromaDB unavailable, falling back to JSON store:', err.message)
    return new FallbackStore()
  }
}
```

### ChromaDB Backend (src/store/chroma.ts)

Use the `chromadb` npm package:

```typescript
import { ChromaClient, Collection } from 'chromadb'

export class ChromaStore implements VectorStore {
  readonly storeType = 'chroma' as const
  private client: ChromaClient
  private collection: Collection | null = null

  constructor() {
    this.client = new ChromaClient({ path: config.chromaUrl })
  }

  async ping(): Promise<void> {
    await this.client.heartbeat()
  }

  private async getCollection(): Promise<Collection> {
    if (!this.collection) {
      this.collection = await this.client.getOrCreateCollection({
        name: config.chromaCollection,
        metadata: { 'hnsw:space': 'cosine' }
      })
    }
    return this.collection
  }

  async upsertAll(chunks: EmbeddedChunk[]): Promise<void> {
    const col = await this.getCollection()
    // Filter out chunks with no embedding
    const valid = chunks.filter(c => c.embedding.length > 0)

    // ChromaDB upsert in batches of 100
    const batchSize = 100
    for (let i = 0; i < valid.length; i += batchSize) {
      const batch = valid.slice(i, i + batchSize)
      await col.upsert({
        ids: batch.map(c => c.id),
        embeddings: batch.map(c => c.embedding),
        documents: batch.map(c => c.text),
        metadatas: batch.map(c => ({
          docId: c.docId,
          source: c.source,
          sourceType: c.sourceType,
          sessionNumber: c.sessionNumber ?? -1,
          title: c.title,
          chunkIndex: c.chunkIndex,
          totalChunks: c.totalChunks,
          ...c.metadata
        }))
      })
    }
  }

  async query(embedding: number[], topK: number, filter?: StoreFilter): Promise<QueryResult[]> {
    const col = await this.getCollection()
    const where: Record<string, any> = {}
    if (filter?.sourceType) where['sourceType'] = { '$eq': filter.sourceType }
    if (filter?.sessionNumber !== undefined) where['sessionNumber'] = { '$eq': filter.sessionNumber }

    const results = await col.query({
      queryEmbeddings: [embedding],
      nResults: topK,
      where: Object.keys(where).length > 0 ? where : undefined,
      include: ['documents', 'metadatas', 'distances']
    })

    return (results.ids[0] ?? []).map((id, i) => ({
      chunk: {
        id,
        docId: results.metadatas[0][i].docId as string,
        source: results.metadatas[0][i].source as string,
        sourceType: results.metadatas[0][i].sourceType as string,
        sessionNumber: results.metadatas[0][i].sessionNumber as number,
        title: results.metadatas[0][i].title as string,
        chunkIndex: results.metadatas[0][i].chunkIndex as number,
        totalChunks: results.metadatas[0][i].totalChunks as number,
        text: results.documents[0][i] ?? '',
        metadata: results.metadatas[0][i] as Record<string, any>
      },
      score: 1 - (results.distances[0][i] ?? 1),  // chroma returns L2/cosine distance
      rank: i + 1
    }))
  }

  async count(): Promise<number> {
    const col = await this.getCollection()
    return col.count()
  }

  async reset(): Promise<void> {
    await this.client.deleteCollection(config.chromaCollection)
    this.collection = null
  }
}
```

### Fallback JSON Store (src/store/fallback.ts)

In-memory store with JSON persistence. Uses pure cosine similarity:

```typescript
import { writeFile, readFile } from 'fs/promises'
import { existsSync } from 'fs'

const STORE_PATH = 'data/fallback-store.json'

export class FallbackStore implements VectorStore {
  readonly storeType = 'fallback' as const
  private chunks: EmbeddedChunk[] = []
  private loaded = false

  constructor() {
    this.loadFromDisk()  // async, non-blocking
  }

  private async loadFromDisk(): Promise<void> {
    if (existsSync(STORE_PATH)) {
      const raw = await readFile(STORE_PATH, 'utf-8')
      this.chunks = JSON.parse(raw)
      this.loaded = true
      console.log(`[FallbackStore] Loaded ${this.chunks.length} chunks from disk`)
    } else {
      this.loaded = true
    }
  }

  private async saveToDisk(): Promise<void> {
    await writeFile(STORE_PATH, JSON.stringify(this.chunks, null, 2), 'utf-8')
  }

  async upsertAll(chunks: EmbeddedChunk[]): Promise<void> {
    const map = new Map(this.chunks.map(c => [c.id, c]))
    for (const chunk of chunks) {
      if (chunk.embedding.length > 0) map.set(chunk.id, chunk)
    }
    this.chunks = Array.from(map.values())
    await this.saveToDisk()
  }

  async query(embedding: number[], topK: number, filter?: StoreFilter): Promise<QueryResult[]> {
    let candidates = this.chunks.filter(c => c.embedding.length > 0)
    if (filter?.sourceType) candidates = candidates.filter(c => c.sourceType === filter.sourceType)
    if (filter?.sessionNumber !== undefined) candidates = candidates.filter(c => c.sessionNumber === filter.sessionNumber)

    const scored = candidates.map(c => ({
      chunk: c,
      score: cosineSimilarity(embedding, c.embedding)
    }))

    scored.sort((a, b) => b.score - a.score)

    return scored.slice(0, topK).map((s, i) => {
      const { embedding: _emb, ...chunkWithoutEmbedding } = s.chunk
      return { chunk: chunkWithoutEmbedding, score: s.score, rank: i + 1 }
    })
  }

  async count(): Promise<number> {
    return this.chunks.length
  }

  async reset(): Promise<void> {
    this.chunks = []
    if (existsSync(STORE_PATH)) {
      await writeFile(STORE_PATH, '[]', 'utf-8')
    }
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0
  let dot = 0, normA = 0, normB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom === 0 ? 0 : dot / denom
}
```

## Interface
- `getStore()` — async factory, call once at server startup, reuse instance
- `store.upsertAll(chunks)` — idempotent bulk insert
- `store.query(embedding, topK, filter?)` — returns ranked results
- `store.count()` — for health check
- `store.reset()` — for re-ingestion workflow

## Constraints
- ChromaDB must be run as a separate process: `chroma run --path ./data/chroma-db`
- The fallback store must be fully functional without ChromaDB installed
- Cosine similarity implementation must handle zero vectors without division by zero
- Fallback store `loadFromDisk()` must complete before the first `query()` — use an async init guard if needed
- ChromaDB distance field is cosine distance (0=identical, 2=opposite); convert to similarity with `1 - distance`
- Metadata values in ChromaDB must be scalar (string | number | boolean) — no nested objects

## Examples
```typescript
const store = await getStore()
// => "[Store] ChromaDB connected at http://localhost:8000"

await store.upsertAll(embeddedChunks)
// => upserts 200 chunks in 2 batches

const results = await store.query(queryEmbedding, 8, { sourceType: 'lecture-note' })
// => [
//   { chunk: { title: "Transformer Architecture", text: "...", ... }, score: 0.92, rank: 1 },
//   { chunk: { title: "Attention Mechanism", text: "...", ... }, score: 0.87, rank: 2 },
//   ...
// ]
```
