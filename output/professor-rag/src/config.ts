import 'dotenv/config';

export const config = {
  googleApiKey: process.env.GOOGLE_API_KEY!,
  useFallbackStore: process.env.USE_FALLBACK_STORE === 'true',
  port: parseInt(process.env.PORT ?? '3000'),
  courseMarkdownDir: process.env.COURSE_MARKDOWN_DIR ?? '/home/opc/dba-course/genai-pretrained-models/markdown',
  courseSlidesDir: process.env.COURSE_SLIDES_DIR ?? '/home/opc/dba-course/genai-pretrained-models/slides',
  embeddingModel: process.env.EMBEDDING_MODEL ?? 'text-embedding-004',
  generationModel: process.env.GENERATION_MODEL ?? 'gemini-2.0-flash',
  topK: 8,
  chunkSize: 800,
  chunkOverlap: 150,
} as const;
