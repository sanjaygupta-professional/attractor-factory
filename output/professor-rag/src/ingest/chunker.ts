import 'dotenv/config';
import type { RawDocument } from './loader.ts';

export interface DocumentChunk {
  id: string;
  docId: string;
  source: string;
  sourceType: string;
  sessionNumber?: number;
  title: string;
  chunkIndex: number;
  totalChunks: number;
  text: string;
  metadata: Record<string, string | number>;
}

const MIN_CHUNK_SIZE = 50;

// Sliding window chunker for PDF content (no reliable heading structure)
function slidingChunks(text: string, size: number, overlap: number): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    // Snap to last sentence boundary if not at end of text
    if (end < text.length) {
      const lastPeriod = text.lastIndexOf('. ', end);
      if (lastPeriod > start + size / 2) {
        end = lastPeriod + 2;
      } else {
        const lastSpace = text.lastIndexOf(' ', end);
        if (lastSpace > start) end = lastSpace + 1;
      }
    }
    const chunk = text.slice(start, end).trim();
    if (chunk.length >= MIN_CHUNK_SIZE) {
      chunks.push(chunk);
    }
    // Ensure we always advance by at least (size - overlap) to prevent infinite loops
    const minAdvance = Math.max(size - overlap, 100);
    const nextStart = end - overlap;
    start = Math.max(nextStart, start + minAdvance);
    if (start >= text.length) break;
  }
  return chunks;
}

// Split text into sections by headings, then sub-split large sections
// Avoids lookbehind regex for performance
function chunkMarkdown(
  content: string,
  chunkSize: number,
): string[] {
  const results: string[] = [];

  // Split on heading lines manually (find lines starting with # ## ###)
  const lines = content.split('\n');
  const sections: string[] = [];
  let currentSection = '';

  for (const line of lines) {
    if (/^#{1,3} /.test(line) && currentSection.trim().length > 0) {
      sections.push(currentSection);
      currentSection = line + '\n';
    } else {
      currentSection += line + '\n';
    }
  }
  if (currentSection.trim().length > 0) {
    sections.push(currentSection);
  }

  for (const section of sections) {
    const trimmed = section.trim();
    if (trimmed.length < MIN_CHUNK_SIZE) continue;

    if (trimmed.length <= chunkSize) {
      results.push(trimmed);
      continue;
    }

    // Section too big — split by paragraph
    const paragraphs = trimmed.split(/\n\n+/);
    let accumulated = '';

    for (const para of paragraphs) {
      const p = para.trim();
      if (!p) continue;

      const candidate = accumulated ? accumulated + '\n\n' + p : p;
      if (candidate.length <= chunkSize) {
        accumulated = candidate;
      } else {
        if (accumulated.length >= MIN_CHUNK_SIZE) {
          results.push(accumulated);
        }
        // If single paragraph is still too big, split by sentence boundary
        if (p.length > chunkSize) {
          let sentStart = 0;
          let sentBuf = '';
          while (sentStart < p.length) {
            // Find next sentence end
            let nextPeriod = p.indexOf('. ', sentStart);
            if (nextPeriod === -1) nextPeriod = p.length - 2;
            const sent = p.slice(sentStart, nextPeriod + 2);
            if ((sentBuf + sent).length <= chunkSize) {
              sentBuf += sent;
            } else {
              if (sentBuf.length >= MIN_CHUNK_SIZE) results.push(sentBuf.trim());
              sentBuf = sent;
            }
            sentStart = nextPeriod + 2;
            if (sentStart >= p.length) break;
          }
          if (sentBuf.length >= MIN_CHUNK_SIZE) results.push(sentBuf.trim());
          accumulated = '';
        } else {
          accumulated = p;
        }
      }
    }
    if (accumulated.length >= MIN_CHUNK_SIZE) {
      results.push(accumulated);
    }
  }

  return results;
}

export function chunkDocument(
  doc: RawDocument,
  chunkSize = 800,
  chunkOverlap = 150
): DocumentChunk[] {
  const rawChunks: string[] =
    doc.sourceType === 'slide' || doc.sourceType === 'paper'
      ? slidingChunks(doc.content, chunkSize, chunkOverlap)
      : chunkMarkdown(doc.content, chunkSize);

  const total = rawChunks.length;

  return rawChunks.map((raw, index) => {
    const contextPrefix = `[Source: ${doc.source} | ${doc.title}]`;
    const text = `${contextPrefix}\n${raw}`;

    return {
      id: `${doc.id}-chunk-${index}`,
      docId: doc.id,
      source: doc.source,
      sourceType: doc.sourceType,
      sessionNumber: doc.sessionNumber,
      title: doc.title,
      chunkIndex: index,
      totalChunks: total,
      text,
      metadata: {
        charCount: text.length,
        wordCount: text.split(/\s+/).filter(Boolean).length,
        contextPrefix,
      },
    };
  });
}

export function chunkDocuments(
  docs: RawDocument[],
  chunkSize = 800,
  chunkOverlap = 150
): DocumentChunk[] {
  const all: DocumentChunk[] = [];
  for (const doc of docs) {
    const chunks = chunkDocument(doc, chunkSize, chunkOverlap);
    all.push(...chunks);
  }
  return all;
}
