/** A persistent local MongoDB for development. No Docker or installer needed; data lives in .data/db. */
import { mkdirSync } from 'node:fs';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server';

const PORT = 27117;
const dbPath = fileURLToPath(new URL('../.data/db', import.meta.url));

const inUse = await new Promise<boolean>((resolve) => {
  const socket = connect(PORT, '127.0.0.1');
  socket.once('connect', () => {
    socket.destroy();
    resolve(true);
  });
  socket.once('error', () => resolve(false));
});

if (inUse) {
  console.log(`Port ${PORT} is already serving a database. Using that one.`);
  setInterval(() => undefined, 1 << 30); // stay alive so `npm run dev` keeps the other processes running
} else {
  mkdirSync(dbPath, { recursive: true });
  const server = await MongoMemoryServer.create({ instance: { port: PORT, ip: '127.0.0.1', dbPath, storageEngine: 'wiredTiger' } });
  console.log(`MongoDB ready on mongodb://127.0.0.1:${PORT} (data in .data/db)`);
  const stop = () => void server.stop({ doCleanup: false }).then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
