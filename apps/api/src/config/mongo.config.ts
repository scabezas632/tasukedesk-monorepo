import { registerAs } from '@nestjs/config';
import { parseEnv } from './env.js';

/** Typed `mongo` namespace. The factory runs when the app is created, so it fails the boot (not at import time). */
export const mongoConfig = registerAs('mongo', () => {
  const env = parseEnv(process.env);
  return { uri: env.MONGODB_URI, serverSelectionTimeoutMs: env.MONGODB_SERVER_SELECTION_TIMEOUT_MS };
});
