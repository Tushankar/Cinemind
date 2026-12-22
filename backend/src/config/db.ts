import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

export async function connectDb(): Promise<void> {
  const { MONGODB_URI, MONGODB_DB_NAME } = env();
  mongoose.set('strictQuery', true);
  await mongoose.connect(MONGODB_URI, {
    dbName: MONGODB_DB_NAME,
    autoIndex: false,
    serverSelectionTimeoutMS: 10_000,
  });
  const actual = mongoose.connection.db?.databaseName;
  if (actual !== MONGODB_DB_NAME) {
    await mongoose.disconnect();
    throw new Error(`Database isolation check failed: connected to "${actual}", expected "${MONGODB_DB_NAME}"`);
  }
  logger.info({ db: actual }, 'MongoDB connected');
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}

export function dbState(): 'connected' | 'disconnected' {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected ? 'connected' : 'disconnected';
}
