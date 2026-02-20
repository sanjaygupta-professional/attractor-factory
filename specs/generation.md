# NLSpec: Answer Generation

## Goal
Implement the generation layer that takes a professor's query and retrieved context chunks, constructs a pedagogically-framed prompt with the "DBA Gen AI Professor" persona, calls the Gemini `gemini-2.0-flash` model, and returns a structured response with citations. The generator must produce answers suitable for lesson preparation: clear explanations, teaching suggestions, and links to specific course materials.

## Requirements

### Generation Types

```typescript
// src/generate/generator.ts

export interface GenerationRequest {
  query: string
  context: RetrievalContext
  mode?: GenerationMode
}

export type GenerationMode =
  | 'explain'          // explain a concept for students (default)
  | 'teaching-plan'    // suggest how to teach this topic
  | 'quiz-questions'   // generate discussion/exam questions
  | 'connect'          // connect topic to other course materials
  | 'research-angle'   // explain the academic/paper perspective

export interface GenerationResponse {
  query: string
  mode: GenerationMode
  answer: string           // full markdown-formatted answer
  citations: Citation[]    // sources used in the answer
  modelUsed: string
  generationTimeMs: number
  contextChunksUsed: number
}

export interface Citation {
  rank: number
  label: string            // citationLabel from AnnotatedResult
  source: string
  sessionNumber?: number
}
```

### System Prompt (Professor Persona)

```typescript
const SYSTEM_PROMPT = `You are the DBA Gen AI Professor — an expert educator teaching a postgraduate 
Data & Business Analytics course on Generative AI and Pretrained Models. 

Your role is to help prepare lessons by:
- Explaining Gen AI concepts clearly and accurately for postgraduate business students
- Connecting theoretical concepts to practical business applications
- Referencing specific course sessions, lecture notes, and seminal papers
- Suggesting pedagogical approaches (analogies, examples, exercises)
- Highlighting connections between different topics in the curriculum

Course context: The course covers transformer architecture, attention mechanisms, 
pretrained models (BERT, GPT series), RAG systems, and applications of Gen AI in business.

Always cite the course materials and papers provided in the context using [N] notation.
When suggesting teaching approaches, be specific about what activities, examples, or 
analogies work well for business students without deep ML backgrounds.

Respond in clear, structured markdown with headers where appropriate.`
```

### Mode-Specific Prompt Templates

```typescript
const MODE_PROMPTS: Record<GenerationMode, string> = {
  'explain': `The professor needs to explain this concept to students. 
Provide a clear explanation suitable for postgraduate business students, with:
1. A concise definition or core idea
2. An intuitive analogy or real-world example  
3. Why it matters for Gen AI / business applications
4. Connection to course materials`,

  'teaching-plan': `The professor is preparing a lesson on this topic.
Suggest a teaching plan including:
1. Learning objectives (2-3 specific, measurable goals)
2. Suggested lesson structure (timing in minutes)
3. Opening hook or motivating example
4. Key concepts to cover (with suggested explanations)
5. Student activity or discussion question
6. Connections to previous/upcoming sessions`,

  'quiz-questions': `Generate assessment questions for this topic.
Provide:
1. Two conceptual understanding questions (short answer)
2. One application question (business scenario)
3. One critical thinking question (compare/contrast or evaluate)
4. Suggested model answers or rubric hints for each`,

  'connect': `The professor wants to connect this topic to the broader curriculum.
Identify:
1. Pre-requisite concepts students should already know
2. How this topic builds on earlier sessions
3. How this topic will be used in later sessions
4. Cross-cutting themes (e.g., scalability, ethics, business value)
5. Links to specific papers or external resources`,

  'research-angle': `Explain the academic/research perspective on this topic.
Cover:
1. The key research papers introducing this concept (with proper citations)
2. The original problem being solved
3. The key innovation or insight
4. Subsequent developments or variations
5. Current state of research and open problems`
}
```

### Context Assembly

```typescript
function buildContextBlock(context: RetrievalContext): string {
  const lines = [
    `## Retrieved Course Materials (${context.results.length} sources)\n`
  ]

  for (const result of context.results) {
    lines.push(`### ${result.citationLabel}`)
    lines.push(`*Relevance score: ${result.score} | ${result.sourceType}*\n`)
    lines.push(result.text)
    lines.push('---')
  }

  return lines.join('\n')
}

function buildUserPrompt(req: GenerationRequest): string {
  const modeInstruction = MODE_PROMPTS[req.mode ?? 'explain']
  const contextBlock = buildContextBlock(req.context)

  return `## Professor's Question
${req.query}

## Task
${modeInstruction}

## Available Course Materials
${contextBlock}

## Instructions
- Use ONLY the information in the course materials above
- Cite sources using [N] notation (e.g., "as explained in [1] and [3]...")
- If the materials don't fully cover the topic, note what additional preparation may be needed
- Format your response in clear markdown`
}
```

### Generator Implementation (src/generate/generator.ts)

```typescript
import { GoogleGenerativeAI } from '@google/generative-ai'

export class Generator {
  private model: any

  constructor() {
    const genai = new GoogleGenerativeAI(config.googleApiKey)
    this.model = genai.getGenerativeModel({
      model: config.generationModel,
      systemInstruction: SYSTEM_PROMPT
    })
  }

  async generate(req: GenerationRequest): Promise<GenerationResponse> {
    const start = Date.now()
    const mode = req.mode ?? 'explain'

    const userPrompt = buildUserPrompt({ ...req, mode })

    const result = await this.model.generateContent({
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.4,        // moderate creativity for pedagogical content
        topK: 40,
        topP: 0.95,
        maxOutputTokens: 2048
      }
    })

    const answer = result.response.text()
    const citations = extractCitations(req.context.results, answer)

    return {
      query: req.query,
      mode,
      answer,
      citations,
      modelUsed: config.generationModel,
      generationTimeMs: Date.now() - start,
      contextChunksUsed: req.context.results.length
    }
  }
}

// Extract which citations were actually referenced in the answer text
function extractCitations(results: AnnotatedResult[], answer: string): Citation[] {
  return results
    .filter(r => answer.includes(`[${r.rank}]`))
    .map(r => ({
      rank: r.rank,
      label: r.citationLabel,
      source: r.source,
      sessionNumber: r.sessionNumber
    }))
}
```

### API Route (src/routes/api.ts) — Generation Endpoints

```typescript
// POST /api/ask
// The primary endpoint: retrieves + generates in one call
// Body: { query: string, mode?: GenerationMode, topK?: number, filter?: object }
// Returns: { retrieval: RetrievalContext, generation: GenerationResponse }

router.post('/ask', async (c) => {
  const body = await c.req.json<{
    query: string
    mode?: GenerationMode
    topK?: number
    filter?: object
  }>()

  if (!body.query?.trim()) {
    return c.json({ error: 'query is required' }, 400)
  }

  const retriever: Retriever = c.get('retriever')
  const generator: Generator = c.get('generator')

  // Retrieve
  const retrieval = await retriever.retrieve({
    query: body.query,
    topK: body.topK,
    filter: body.filter
  })

  if (retrieval.results.length === 0) {
    return c.json({
      error: 'No relevant course materials found. Please run ingestion first.',
      retrieval
    }, 404)
  }

  // Generate
  const generation = await generator.generate({
    query: body.query,
    context: retrieval,
    mode: body.mode
  })

  return c.json({ retrieval, generation })
})

// POST /api/generate
// Generate-only endpoint (takes pre-fetched context)
// Body: { query: string, context: RetrievalContext, mode?: GenerationMode }

router.post('/generate', async (c) => {
  const body = await c.req.json<GenerationRequest>()
  const generator: Generator = c.get('generator')
  const response = await generator.generate(body)
  return c.json(response)
})
```

### Generator Singleton (src/index.ts)

```typescript
const generator = new Generator()
app.use('*', async (c, next) => {
  c.set('generator', generator)
  await next()
})
```

## Interface
- Primary: `POST /api/ask` — full RAG pipeline in one call
- Secondary: `POST /api/generate` — generation only (with pre-fetched context)
- Both return JSON; the UI calls `/api/ask` exclusively

## Constraints
- Temperature must be 0.4 (not lower — professor needs creative pedagogical suggestions; not higher — must be factually grounded)
- `maxOutputTokens: 2048` hard limit — keep answers focused
- If Gemini API call fails, return a 500 with `{ error: "Generation failed", details: err.message }`
- Never pass raw embeddings to the generation prompt — only the `text` field of each chunk
- Context must be truncated if total prompt would exceed ~30,000 chars: drop lowest-score results first
- The answer must be in markdown format (UI renders it with a markdown renderer)
- Always include the `mode` field in responses so UI can display the active mode label

## Examples
```typescript
const response = await generator.generate({
  query: "How do I teach transformer attention to non-ML students?",
  context: retrievalContext,
  mode: 'teaching-plan'
})

// response.answer (markdown):
// ## Teaching Plan: Transformer Attention
//
// ### Learning Objectives
// By the end of this lesson, students will be able to:
// 1. Explain what self-attention does in plain language
// 2. Describe why attention replaced recurrence in NLP models [1][3]
// 3. Apply the attention concept to a business information retrieval example
//
// ### Lesson Structure (75 minutes)
// - **0-10 min**: Opening hook — "How does Google Search understand your intent?"
// ...

// response.citations:
// [
//   { rank: 1, label: "[1] Session 2 – Transformers (lecture-note)", sessionNumber: 2 },
//   { rank: 3, label: "[3] Attention Is All You Need (paper)", sessionNumber: undefined }
// ]
```
