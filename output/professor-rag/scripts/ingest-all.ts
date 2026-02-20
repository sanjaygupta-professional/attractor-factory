import 'dotenv/config';
import { loadAllSources } from '../src/ingest/loader.ts';
import { chunkDocuments } from '../src/ingest/chunker.ts';
import { embedChunks } from '../src/embed/embedder.ts';
import { getStore } from '../src/store/index.ts';

async function main() {
  console.log('=== DBA Gen AI Professor - Knowledge Base Ingestion ===\n');

  console.log('[1/4] Loading sources...');
  const docs = await loadAllSources();
  console.log(`  Loaded ${docs.length} documents\n`);

  if (docs.length === 0) {
    console.error('No documents found! Check COURSE_MARKDOWN_DIR and COURSE_SLIDES_DIR in .env');
    process.exit(1);
  }

  console.log('[2/4] Chunking...');
  const chunks = chunkDocuments(docs);
  console.log(`  Created ${chunks.length} chunks\n`);

  // Save raw chunks for debugging
  await Bun.write(
    'data/chunks/raw-chunks.json',
    JSON.stringify(
      chunks.map(c => ({
        id: c.id,
        docId: c.docId,
        source: c.source,
        sourceType: c.sourceType,
        title: c.title,
        chunkIndex: c.chunkIndex,
        totalChunks: c.totalChunks,
        textLength: c.text.length,
        textPreview: c.text.slice(0, 200),
      })),
      null,
      2
    )
  );

  console.log('[3/4] Embedding (this may take a few minutes)...');
  const embedded = await embedChunks(chunks);
  const successCount = embedded.filter(c => c.embedding.length > 0).length;
  console.log(`  Embedded ${successCount}/${chunks.length} chunks\n`);

  // Cache embedded chunks
  console.log('  Saving embedded chunks cache...');
  await Bun.write('data/chunks/embedded-chunks.json', JSON.stringify(embedded));

  console.log('[4/4] Storing in vector store...');
  const store = await getStore();
  await store.upsertAll(embedded);
  const count = await store.count();
  console.log(`  Store now contains ${count} chunks\n`);

  console.log('=== Ingestion complete! ===');
}

main().catch(err => {
  console.error('Ingestion failed:', err);
  process.exit(1);
});
