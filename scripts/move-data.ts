/**
 * Moves the catalogue and one account to another server.
 *   npx tsx scripts/move-data.ts export <file> <account id>   that account becomes the owner; sign-ins are not carried over
 *   npx tsx scripts/move-data.ts import <file>                only into a database without accounts
 * The file holds personal data. Copy it over a private connection and delete it afterwards.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../backend/src/config/db.js';
import { ensureIndexes } from '../backend/src/models.js';

const { EJSON, ObjectId } = mongoose.mongo.BSON;
const [action, file, account] = process.argv.slice(2);
const OWNED = ['watchHistory', 'watchlists', 'feedbackEvents', 'tasteProfiles', 'tasteProfileSnapshots', 'recommendationHistory', 'conversations'];

await connectDb();
const db = mongoose.connection.db!;
const counts: Record<string, number> = {};

if (action === 'export' && file && account) {
  const owner = new ObjectId(account);
  if (!(await db.collection('users').findOne({ _id: owner }))) throw new Error('No such account');
  const plan: [string, object][] = [
    ['users', { _id: owner }],
    ...OWNED.map((name): [string, object] => [name, { userId: owner }]),
    ['embeddings', { userId: { $in: [owner, null] } }],
    // Titles that were only looked at are fetched again when needed.
    ['movies', { passingSince: null }],
    ['series', { passingSince: null }],
    ['seasons', {}],
    ['episodes', {}],
  ];
  const lines = async function* () {
    for (const [name, filter] of plan) {
      for await (const doc of db.collection(name).find(filter)) {
        if (name === 'users') Object.assign(doc, { role: 'admin', refreshTokens: [] });
        counts[name] = (counts[name] ?? 0) + 1;
        yield `${JSON.stringify([name, EJSON.serialize(doc)])}\n`;
      }
    }
  };
  await pipeline(Readable.from(lines()), createGzip(), createWriteStream(file));
} else if (action === 'import' && file) {
  if (await db.collection('users').countDocuments()) throw new Error('This database already has accounts, so nothing was imported');
  const waiting = new Map<string, mongoose.mongo.BSON.Document[]>();
  const save = async (name: string) => {
    const docs = waiting.get(name) ?? [];
    waiting.delete(name);
    if (docs.length) counts[name] = (counts[name] ?? 0) + (await db.collection(name).insertMany(docs)).insertedCount;
  };
  let user: mongoose.mongo.BSON.Document | undefined;
  for await (const line of createInterface({ input: createReadStream(file).pipe(createGunzip()) })) {
    const [name, raw] = JSON.parse(line) as [string, object];
    const doc = EJSON.deserialize(raw) as mongoose.mongo.BSON.Document;
    if (name === 'users') {
      user = doc;
      continue;
    }
    const list = waiting.get(name) ?? [];
    waiting.set(name, [...list, doc]);
    if (list.length >= 199) await save(name);
  }
  for (const name of [...waiting.keys()]) await save(name);
  await ensureIndexes();
  // Last, so an import that broke off halfway is noticed: there is no account to sign in to.
  if (user) counts.users = (await db.collection('users').insertOne(user)).insertedId ? 1 : 0;
} else {
  throw new Error('Use: export <file> <account id>, or import <file>');
}
console.log(action, counts);
await disconnectDb();
