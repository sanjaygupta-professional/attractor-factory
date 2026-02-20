# NLSpec: Project Architecture

## Goal
Scaffold a full-stack RAG assistant application called "DBA Gen AI Professor" using Bun, Hono, ChromaDB, and Gemini APIs. The application helps a professor prepare new Gen AI lessons by retrieving relevant content from a curated knowledge base of course materials and research papers, then generating pedagogically-framed answers.

## Requirements

### Project Structure
```
~/attractor-factory/
├── package.json
├── tsconfig.json
├── .env
├── src/
│   ├── index.ts              # Hono server entry point
│   ├── config.ts             # Central config (env vars, constants)
│   ├── ingest/
│   │   ├── loader.ts         # File loading (markdown + PDF)
│   │   └── chunker.ts        # Text chunking logic
│   ├── embed/
│   │   └── embedder.ts       # Gemini embedding calls
│   ├── store/
│   │   ├── chroma.ts         # ChromaDB vector store adapter
│   │   ├── fallback.ts       # JSON cosine similarity fallback store
│   │   └── index.ts          # Store factory (chroma or fallback)
│   ├── retrieve/
│   │   └── retriever.ts      # Similarity search + reranking
│   ├── generate/
│   │   └── generator.ts      # Gemini generation with professor persona
│   ├── routes/
│   │   ├── api.ts            # REST API routes (Hono router)
│   │   └── ingest.ts         # Ingestion trigger routes
│   └── public/
│       ├── index.html        # Main UI page
│       ├── style.css         # Styling
│       └── app.js            # Frontend JS
├── data/
│   ├── chunks/               # Exported chunk JSON for inspection
│   └── fallback-store.json   # Fallback vector store persistence
├── scripts/
│   └── ingest-all.ts         # One-shot ingestion script
└── specs/                    # This directory
```

### Dependencies (package.json)
```json
{
  "name": "dba-genai-professor",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "bun run --watch src/index.ts",
    "start": "bun run src/index.ts",
    "ingest": "bun run scripts/ingest-all.ts"
  },
  "dependencies": {
    "hono": "^4.6.0",
    "chromadb": "^1.9.0",
    "@google/generative-ai": "^0.21.0",
    "pdf-parse": "^1.1.1",
    "dotenv": "^16.4.5"
  },
  "devDependencies": {
    "@types/bun": "latest",
    "typescript": "^5.6.0"
  }
}
```

### Environment Variables (.env)
```
GOOGLE_API_KEY=<gemini_api_key>
CHROMA_URL=http://localhost:8000
CHROMA_COLLECTION=dba_genai_professor
USE_FALLBACK_STORE=false
PORT=3000
COURSE_MARKDOWN_DIR=/home/opc/dba-course/genai-pretrained-models/markdown
COURSE_SLIDES_DIR=/home/opc/dba-course/genai-pretrained-models/slides
```

### tsconfig.json
```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "strict": true,
    "skipLibCheck": true
  }
}
```

### config.ts
Export a typed config object reading from `process.env`:
```typescript
export const config = {
  googleApiKey: process.env.GOOGLE_API_KEY!,
  chromaUrl: process.env.CHROMA_URL ?? 'http://localhost:8000',
  chromaCollection: process.env.CHROMA_COLLECTION ?? 'dba_genai_professor',
  useFallbackStore: process.env.USE_FALLBACK_STORE === 'true',
  port: parseInt(process.env.PORT ?? '3000'),
  courseMarkdownDir: process.env.COURSE_MARKDOWN_DIR!,
  courseSlidesDir: process.env.COURSE_SLIDES_DIR!,
  embeddingModel: 'text-embedding-004',
  generationModel: 'gemini-2.0-flash',
  topK: 8,
  chunkSize: 800,      // characters
  chunkOverlap: 150,   // characters
}
```

### Server Entry Point (src/index.ts)
```typescript
import { Hono } from 'hono'
import { serve } from 'bun'
import { serveStatic } from 'hono/bun'
import { apiRouter } from './routes/api'
import { ingestRouter } from './routes/ingest'

const app = new Hono()
app.use('/public/*', serveStatic({ root: './src' }))
app.route('/api', apiRouter)
app.route('/ingest', ingestRouter)
app.get('/', (c) => c.redirect('/public/index.html'))

serve({ fetch: app.fetch, port: config.port })
console.log(`DBA Gen AI Professor running on http://localhost:${config.port}`)
```

## Interface
- Entry: `bun run dev` starts server on PORT (default 3000)
- Ingestion: `bun run ingest` runs one-shot ingestion of all sources
- Health check: GET /api/health returns `{ status: "ok", storeType: "chroma"|"fallback", docCount: number }`

## Constraints
- All source files in `src/` use TypeScript with strict mode
- No CommonJS — use ESM (`import`/`export`) throughout
- Never hardcode API keys — always read from process.env
- The server must start even if ChromaDB is unavailable (auto-fallback to JSON store)
- Bun-specific APIs (`Bun.file`, `Bun.write`) preferred over Node fs where applicable

## Examples
```bash
# Install and start
cd ~/attractor-factory
bun install
cp .env.example .env  # then fill in GOOGLE_API_KEY
bun run ingest        # populate knowledge base
bun run dev           # start server
```
