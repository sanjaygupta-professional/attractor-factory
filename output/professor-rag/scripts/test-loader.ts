import { loadAllSources } from '../src/ingest/loader.ts';
const docs = await loadAllSources();
console.log('Documents loaded:', docs.length);
docs.forEach(d => console.log(' -', d.sourceType, '|', d.title, '(' + d.content.length + ' chars)'));
