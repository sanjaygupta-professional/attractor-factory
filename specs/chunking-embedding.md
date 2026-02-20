# NLSpec: Chunking and Embedding

## Goal
Split raw documents into semantically coherent chunks suitable for vector search, then embed each chunk using the Gemini `text-embedding-004` model. The chunking strategy must respect document structure (headings, paragraphs, slide boundaries) and produce chunks of consistent length. Rate limiting and batching must be handled to stay within Gemini API quotas.

## Requirements

### Chunk Data Structure

```typescript
// src/ingest/chunker.ts

export interface DocumentChunk {
  id: string                   // unique: "{docId}-chunk-{index}"
  docId: string                // parent RawDocument.id
  source: string               // parent RawDocument.source (for display)
  sourceType: string           // parent RawDocument.sourceType
  sessionNumber?: number       // inherited from parent
  title: string                // parent document title
  chunkIndex: number           // 0-based within document
  totalChunks: number          // total chunks in this document
  text: string                 // chunk text content
  metadata: Record<string, string | number>
}

export interface EmbeddedChunk extends DocumentChunk {
  embedding: number[]          // 768-dimensional float vector
}
```

### Chunking Strategy (src/ingest/chunker.ts)

Use a sliding window approach with structure awareness:

```typescript
export function chunkDocuments(docs: RawDocument[]): DocumentChunk[]

export function chunkDocument(doc: RawDocument): DocumentChunk[]
```

**Algorithm:**
1. **Markdown documents** (lecture-notes, assignment): Split on headings first
   - Split text on `/^#{1,3} .+$/m` to get heading-delimited sections
   - If a section > `config.chunkSize` chars, sub-split by paragraph (`\n\n`)
   - If a paragraph > `config.chunkSize`, sub-split by sentence (`. ` boundary)
   - Prepend the heading text to each sub-chunk for context
   - Apply overlap: last `config.chunkOverlap` chars of previous chunk prepended

2. **PDF documents** (slides, papers): Split by character window
   - No heading detection (PDF text lacks reliable heading markers)
   - Sliding window: `chunkSize=800, overlap=150` characters
   - Split at sentence boundaries within the window (find last `. ` before window end)
   - Never split in the middle of a word

3. **All chunks**: filter out chunks with < 50 characters (noise/empty)

**Overlap implementation:**
```typescript
function slidingChunks(text: string, size: number, overlap: number): string[] {
  const chunks: string[] = []
  let start = 0
  while (start < text.length) {
    let end = Math.min(start + size, text.length)
    // Snap to last sentence boundary if not at end
    if (end < text.length) {
      const lastPeriod = text.lastIndexOf('. ', end)
      if (lastPeriod > start + size / 2) end = lastPeriod + 2
    }
    chunks.push(text.slice(start, end).trim())
    start = end - overlap
    if (start >= text.length) break
  }
  return chunks.filter(c => c.length >= 50)
}
```

**Context injection**: Each chunk's `text` field should be prefixed with:
```
[Source: {source} | {title}]
{chunk text}
```
This ensures the embedding captures source context. Store the prefix separately in `metadata.contextPrefix` if needed for display stripping.

### Embedding Implementation (src/embed/embedder.ts)

```typescript
import { GoogleGenerativeAI } from '@google/generative-ai'

const genai = new GoogleGenerativeAI(config.googleApiKey)
const embeddingModel = genai.getGenerativeModel({ model: config.embeddingModel })

export async function embedChunks(chunks: DocumentChunk[]): Promise<EmbeddedChunk[]>

export async function embedText(text: string): Promise<number[]>
```

**Batching and rate limiting:**
- Gemini text-embedding-004 limit: 100 requests/minute (free tier)
- Batch size: 20 chunks per batch
- Delay between batches: 3 seconds (`await sleep(3000)`)
- Process batches sequentially (not parallel) to respect rate limits
- Log progress: `Embedding batch 3/12 (chunks 41-60)...`

```typescript
async function embedChunks(chunks: DocumentChunk[]): Promise<EmbeddedChunk[]> {
  const results: EmbeddedChunk[] = []
  const batchSize = 20
  const batches = Math.ceil(chunks.length / batchSize)

  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize)
    const batchNum = Math.floor(i / batchSize) + 1
    console.log(`Embedding batch ${batchNum}/${batches}...`)

    // Embed each in batch (parallel within batch is OK)
    const embeddings = await Promise.all(
      batch.map(chunk => embedText(chunk.text))
    )

    results.push(...batch.map((chunk, j) => ({
      ...chunk,
      embedding: embeddings[j]
    })))

    if (i + batchSize < chunks.length) {
      await sleep(3000)
    }
  }
  return results
}
```

**embedText implementation:**
```typescript
async function embedText(text: string): Promise<number[]> {
  // Truncate to 2048 tokens (~8000 chars) if needed
  const truncated = text.slice(0, 8000)
  const result = await embeddingModel.embedContent({
    content: { parts: [{ text: truncated }], role: 'user' },
    taskType: 'RETRIEVAL_DOCUMENT'
  })
  return result.embedding.values
}

// For query embedding (different taskType):
export async function embedQuery(text: string): Promise<number[]> {
  const result = await embeddingModel.embedContent({
    content: { parts: [{ text }], role: 'user' },
    taskType: 'RETRIEVAL_QUERY'
  })
  return result.embedding.values
}
```

**Error handling:**
- Retry individual embedding calls up to 3 times with exponential backoff (1s, 2s, 4s)
- If all retries fail, log the chunk ID and skip (store chunk without embedding — mark `embedding: []`)
- After all batches, report: `Embedded X/Y chunks successfully`

### Persistence
- Write completed `EmbeddedChunk[]` to `data/chunks/embedded-chunks.json` after embedding
- This allows re-running storage without re-embedding (check file existence + age)
- Cache invalidation: if source files have changed, delete this cache file before re-ingesting

## Interface
- Input: `RawDocument[]` from loader
- Output: `EmbeddedChunk[]` ready for vector store upsert
- Side effects:
  - `data/chunks/raw-chunks.json` — pre-embedding chunks (for debugging)
  - `data/chunks/embedded-chunks.json` — post-embedding cache

## Constraints
- Chunk `text` field must be the full text sent to the embedding model (with context prefix)
- Never call embedding API with empty string — skip chunks where `text.trim().length === 0`
- The 768-dim vector returned by text-embedding-004 must be stored as-is (no normalization needed)
- `taskType: 'RETRIEVAL_DOCUMENT'` for chunks stored in DB; `'RETRIEVAL_QUERY'` for query-time embedding
- Memory: with ~200 chunks × 768 floats, JSON store is ~1.2MB — acceptable for fallback

## Examples
```typescript
// A lecture note chunk
{
  id: "a3f1b2c4-chunk-3",
  docId: "a3f1b2c4d5e6f7a8",
  source: "lecture-note:session-01-intro.md",
  sourceType: "lecture-note",
  sessionNumber: 1,
  title: "Introduction to Generative AI",
  chunkIndex: 3,
  totalChunks: 12,
  text: "[Source: lecture-note:session-01-intro.md | Introduction to Generative AI]\n## Transformer Architecture\nThe transformer model introduced in...",
  metadata: { charCount: 743, wordCount: 124 },
  embedding: [0.023, -0.041, 0.187, ...]  // 768 floats
}
```
