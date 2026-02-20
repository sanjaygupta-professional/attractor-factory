import 'dotenv/config';
import pdfParse from 'pdf-parse';
import { createHash } from 'crypto';
import { readdirSync, existsSync } from 'fs';
import { join, basename, extname } from 'path';
import { config } from '../config.ts';

export interface RawDocument {
  id: string;
  source: string;
  sourceType: 'lecture-note' | 'slide' | 'paper' | 'assignment';
  sessionNumber?: number;
  title: string;
  content: string;
  filePath: string;
  metadata: Record<string, string | number>;
}

// Generate stable document ID from source label + content prefix
export function makeDocId(source: string, contentPrefix: string): string {
  return createHash('sha256')
    .update(source + contentPrefix)
    .digest('hex')
    .slice(0, 16);
}

// Extract session number from filenames like:
//   Session_01_... -> 1
//   session-02-... -> 2
//   S01_...        -> 1
//   S02_...        -> 2
function extractSessionNumber(filename: string): number | undefined {
  // Session_01_... or session-01-...
  const sessionMatch = filename.match(/[Ss]ession[-_](\d+)/i);
  if (sessionMatch) return parseInt(sessionMatch[1], 10);
  // S01_... or S02_...
  const sMatch = filename.match(/^S(\d{2})/);
  if (sMatch) return parseInt(sMatch[1], 10);
  return undefined;
}

// Derive title from first # heading or filename slug
function deriveTitle(content: string, filePath: string): string {
  const headingMatch = content.match(/^#\s+(.+)$/m);
  if (headingMatch) return headingMatch[1].trim();
  // Fall back to filename without extension, replace hyphens/underscores with spaces
  return basename(filePath, extname(filePath))
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim();
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function loadMarkdownFile(
  filePath: string,
  sourceType: RawDocument['sourceType'] = 'lecture-note'
): Promise<RawDocument> {
  const rawContent = await Bun.file(filePath).text();
  const content = normalizeWhitespace(rawContent);
  const filename = basename(filePath);
  const sessionNumber = extractSessionNumber(filename);
  const title = deriveTitle(content, filePath);
  const source = `${sourceType}:${filename}`;
  const id = makeDocId(source, content.slice(0, 100));

  return {
    id,
    source,
    sourceType,
    sessionNumber,
    title,
    content,
    filePath,
    metadata: {
      wordCount: content.split(/\s+/).filter(Boolean).length,
      charCount: content.length,
    },
  };
}

export async function loadPdfFile(
  filePath: string,
  sourceType: RawDocument['sourceType'] = 'slide'
): Promise<RawDocument> {
  const buffer = Buffer.from(await Bun.file(filePath).arrayBuffer());
  const data = await pdfParse(buffer);
  const content = normalizeWhitespace(data.text);
  const filename = basename(filePath);
  const sessionNumber = extractSessionNumber(filename);
  const title = deriveTitle(content, filePath);
  const source = `${sourceType}:${filename}`;
  const id = makeDocId(source, content.slice(0, 100));

  return {
    id,
    source,
    sourceType,
    sessionNumber,
    title,
    content,
    filePath,
    metadata: {
      pageCount: data.numpages,
      wordCount: content.split(/\s+/).filter(Boolean).length,
      charCount: content.length,
    },
  };
}

function globFiles(dir: string, ext: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir, { recursive: false })
      .filter((f): f is string => typeof f === 'string' && f.toLowerCase().endsWith(ext))
      .map(f => join(dir, f))
      .sort();
  } catch {
    return [];
  }
}

export async function loadAllSources(): Promise<RawDocument[]> {
  const docs: RawDocument[] = [];
  const counts: Record<string, number> = {
    'lecture-note': 0,
    slide: 0,
    paper: 0,
    assignment: 0,
  };

  // 1. Course lecture notes (markdown)
  const mdFiles = globFiles(config.courseMarkdownDir, '.md');
  for (const filePath of mdFiles) {
    try {
      const doc = await loadMarkdownFile(filePath, 'lecture-note');
      docs.push(doc);
      counts['lecture-note']++;
    } catch (err) {
      console.warn(`[loader] Warning: Could not load markdown ${filePath}:`, (err as Error).message);
    }
  }

  // 2. Course slide PDFs
  const slideFiles = globFiles(config.courseSlidesDir, '.pdf');
  for (const filePath of slideFiles) {
    try {
      const doc = await loadPdfFile(filePath, 'slide');
      docs.push(doc);
      counts['slide']++;
    } catch (err) {
      console.warn(`[loader] Warning: Could not load slide PDF ${filePath}:`, (err as Error).message);
    }
  }

  // 3. Research paper PDFs from data/papers/
  const papersDir = join(process.cwd(), 'data/papers');
  const paperFiles = globFiles(papersDir, '.pdf');
  for (const filePath of paperFiles) {
    try {
      const doc = await loadPdfFile(filePath, 'paper');
      docs.push(doc);
      counts['paper']++;
    } catch (err) {
      console.warn(`[loader] Warning: Could not load paper PDF ${filePath}:`, (err as Error).message);
    }
  }

  // 4. Assignment spec
  const assignmentPath =
    '/home/opc/dba-course/genai-pretrained-models/course-content/Assignment_1_-_Gen_AI-_Pre-Trained_Models.md';
  if (existsSync(assignmentPath)) {
    try {
      const doc = await loadMarkdownFile(assignmentPath, 'assignment');
      docs.push(doc);
      counts['assignment']++;
    } catch (err) {
      console.warn(`[loader] Warning: Could not load assignment ${assignmentPath}:`, (err as Error).message);
    }
  } else {
    console.warn('[loader] Assignment file not found, skipping:', assignmentPath);
  }

  // Log counts
  console.log('[loader] Loaded documents by type:');
  for (const [type, count] of Object.entries(counts)) {
    console.log(`  ${type}: ${count}`);
  }

  // Sort: sourceType asc, sessionNumber asc, title asc
  docs.sort((a, b) => {
    const typeOrder = { 'assignment': 0, 'lecture-note': 1, 'paper': 2, 'slide': 3 };
    const tA = typeOrder[a.sourceType] ?? 99;
    const tB = typeOrder[b.sourceType] ?? 99;
    if (tA !== tB) return tA - tB;
    const sA = a.sessionNumber ?? 9999;
    const sB = b.sessionNumber ?? 9999;
    if (sA !== sB) return sA - sB;
    return a.title.localeCompare(b.title);
  });

  // Write debug file
  try {
    await Bun.write(
      'data/chunks/raw-docs.json',
      JSON.stringify(
        docs.map(d => ({
          id: d.id,
          source: d.source,
          sourceType: d.sourceType,
          sessionNumber: d.sessionNumber,
          title: d.title,
          filePath: d.filePath,
          charCount: d.content.length,
          metadata: d.metadata,
        })),
        null,
        2
      )
    );
  } catch (err) {
    console.warn('[loader] Could not write raw-docs.json:', (err as Error).message);
  }

  return docs;
}
