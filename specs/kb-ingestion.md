# NLSpec: Knowledge Base Ingestion

## Goal
Implement a robust ingestion pipeline that loads all knowledge base sources — course markdown files, course slide PDFs, and research paper PDFs — normalizes them into a unified `RawDocument` format, and prepares them for chunking and embedding. The pipeline must be idempotent and produce consistent metadata for downstream retrieval.

## Requirements

### Source Inventory
The knowledge base contains four categories of sources:

**1. Course Lecture Notes (Markdown)**
- Directory: `config.courseMarkdownDir` (`~/dba-course/genai-pretrained-models/markdown/`)
- Files: 6 session markdown files (e.g., `session-01-intro.md`, `session-02-transformers.md`, etc.)
- Encoding: UTF-8 text, no special preprocessing needed
- Metadata to extract: session number from filename, title from first `#` heading

**2. Course Slide PDFs**
- Directory: `config.courseSlidesDir` (`~/dba-course/genai-pretrained-models/slides/`)
- Files: 6 PDFs corresponding to the 6 sessions
- Parse with `pdf-parse` npm package
- Extract slide text verbatim; strip duplicate whitespace/newlines
- Metadata: session number from filename, page count

**3. Research Paper PDFs**
- Directory: hard-coded list of known papers stored in `data/papers/`
- Papers: `attention-is-all-you-need.pdf`, `rag-paper.pdf`, `bert-paper.pdf`, `gpt3-paper.pdf`
- Same pdf-parse approach as slides
- Metadata: paper title (from filename slug), authors (if extractable from first page text)

**4. Assignment Spec**
- File: `data/assignment-spec.md` or `.txt` in the project data dir
- Treated as a single markdown/text document
- Metadata: type=assignment

### Data Structures

```typescript
// src/ingest/loader.ts

export interface RawDocument {
  id: string              // unique: sha256 of (source + content slice 0-100)
  source: string          // human-readable source label
  sourceType: 'lecture-note' | 'slide' | 'paper' | 'assignment'
  sessionNumber?: number  // 1-6 for course materials, undefined for papers
  title: string           // derived title
  content: string         // full raw text
  filePath: string        // absolute path
  metadata: Record<string, string | number>  // extensible bag
}
```

### Loader Implementation (src/ingest/loader.ts)

```typescript
import pdfParse from 'pdf-parse'
import { createHash } from 'crypto'

// Main entry point: load ALL sources
export async function loadAllSources(): Promise<RawDocument[]>

// Load a single markdown file
export async function loadMarkdownFile(
  filePath: string,
  sourceType: RawDocument['sourceType']
): Promise<RawDocument>

// Load a single PDF file
export async function loadPdfFile(
  filePath: string,
  sourceType: RawDocument['sourceType']
): Promise<RawDocument>

// Derive session number from filename: "session-03-..." -> 3
function extractSessionNumber(filename: string): number | undefined

// Derive title from markdown (first # heading) or PDF filename slug
function deriveTitle(content: string, filePath: string): string

// Generate stable document ID
function makeDocId(source: string, contentPrefix: string): string {
  return createHash('sha256').update(source + contentPrefix).digest('hex').slice(0, 16)
}
```

### loadAllSources() Behavior
1. Glob `config.courseMarkdownDir/**/*.md` — load each as 'lecture-note'
2. Glob `config.courseSlidesDir/**/*.pdf` — load each as 'slide'
3. Glob `data/papers/**/*.pdf` — load each as 'paper'
4. Try to load `data/assignment-spec.md` (or `.txt`) as 'assignment'; skip if not found
5. Return all RawDocuments sorted by: sourceType asc, sessionNumber asc, title asc
6. Log counts per sourceType to console

### PDF Parsing Details
```typescript
import pdfParse from 'pdf-parse'

async function loadPdfFile(filePath: string, sourceType): Promise<RawDocument> {
  const buffer = await Bun.file(filePath).arrayBuffer()
  const data = await pdfParse(Buffer.from(buffer))
  // data.text: full extracted text
  // data.numpages: page count
  const content = normalizeWhitespace(data.text)
  // ...build RawDocument
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
```

### Ingestion Script (scripts/ingest-all.ts)
```typescript
// Full pipeline: load -> chunk -> embed -> store
import { loadAllSources } from '../src/ingest/loader'
import { chunkDocuments } from '../src/ingest/chunker'
import { embedChunks } from '../src/embed/embedder'
import { getStore } from '../src/store/index'

async function main() {
  console.log('[1/4] Loading sources...')
  const docs = await loadAllSources()
  console.log(`Loaded ${docs.length} documents`)

  console.log('[2/4] Chunking...')
  const chunks = chunkDocuments(docs)
  console.log(`Created ${chunks.length} chunks`)

  console.log('[3/4] Embedding...')
  const embedded = await embedChunks(chunks)

  console.log('[4/4] Storing...')
  const store = await getStore()
  await store.upsertAll(embedded)
  console.log('Ingestion complete.')
}

main().catch(console.error)
```

### Ingest API Route (src/routes/ingest.ts)
```typescript
POST /ingest/run
  - Triggers loadAllSources() + full pipeline
  - Returns: { status: "ok", documentsLoaded: N, chunksCreated: M }
  - Long-running: stream progress via SSE or return immediately with jobId

GET /ingest/status
  - Returns last ingestion result (stored in memory or data/ingest-status.json)
```

## Interface
- Input: file system paths from config
- Output: `RawDocument[]` passed to chunker
- Side effect: writes `data/chunks/raw-docs.json` for debugging (pretty-printed, 2-space indent)

## Constraints
- If a file is missing or unreadable, log a warning and skip it — do not throw
- PDF parsing errors (corrupt PDFs) must be caught per-file and logged, not propagated
- `pdf-parse` requires a real `Buffer` (not `Uint8Array`) — always `Buffer.from(arrayBuffer)`
- Total load time for all sources should complete in < 30 seconds on typical hardware
- Do not load the same file twice (deduplicate by absolute filePath)

## Examples
```typescript
const docs = await loadAllSources()
// docs[0] = {
//   id: "a3f1b2c4d5e6f7a8",
//   source: "lecture-note:session-01-intro.md",
//   sourceType: "lecture-note",
//   sessionNumber: 1,
//   title: "Introduction to Generative AI",
//   content: "# Introduction to Generative AI\n\nThis session covers...",
//   filePath: "/home/opc/dba-course/genai-pretrained-models/markdown/session-01-intro.md",
//   metadata: { wordCount: 2847, charCount: 18432 }
// }
```
