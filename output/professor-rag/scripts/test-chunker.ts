import { loadAllSources } from '../src/ingest/loader.ts';
import { chunkDocuments } from '../src/ingest/chunker.ts';
const docs = await loadAllSources();
const chunks = chunkDocuments(docs);
console.log('Chunks created:', chunks.length);
console.log('Sample chunk:', chunks[0]?.text.substring(0, 200));
console.log('\nChunks by source type:');
const byType: Record<string, number> = {};
for (const c of chunks) {
  byType[c.sourceType] = (byType[c.sourceType] ?? 0) + 1;
}
for (const [type, count] of Object.entries(byType)) {
  console.log(' ', type + ':', count);
}
console.log('\nAvg chunk length:', Math.round(chunks.reduce((s,c) => s + c.text.length, 0) / chunks.length), 'chars');
