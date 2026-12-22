/** Creates every collection index and, on Atlas, the vector search index. */
import { connectDb, disconnectDb } from '../backend/src/config/db.js';
import { ensureIndexes } from '../backend/src/models.js';
import { Embedding, VECTOR_INDEX, vectorIndexDefinition } from '../backend/src/modules/embeddings/store.js';

await connectDb();
await ensureIndexes();
console.log('Collection indexes are in place.');
try {
  await Embedding.createCollection();
  const existing = await Embedding.collection.listSearchIndexes(VECTOR_INDEX).toArray();
  if (existing.length) console.log(`${VECTOR_INDEX} already exists.`);
  else {
    await Embedding.collection.createSearchIndex(vectorIndexDefinition());
    console.log(`${VECTOR_INDEX} requested. Atlas takes a minute or two to build it; restart the API afterwards.`);
  }
} catch (err) {
  console.log(`Skipped the vector index: this MongoDB does not support Atlas Vector Search (${(err as Error).message.split('\n')[0]}).`);
}
await disconnectDb();
