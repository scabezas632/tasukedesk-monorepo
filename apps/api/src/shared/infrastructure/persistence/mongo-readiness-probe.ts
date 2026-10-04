import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import type { ReadinessProbe } from '../../application/readiness-probe.js';

/** Ping with a deadline, so a database that went away answers readiness quickly instead of hanging. */
export class MongoReadinessProbe implements ReadinessProbe {
  constructor(
    private readonly connection: Connection,
    private readonly timeoutMs: number,
  ) {}

  async check(): Promise<void> {
    // Plain messages: they never reach a client (the filter answers a generic problem) and carry no URI.
    if (this.connection.readyState !== mongoose.ConnectionStates.connected || this.connection.db === undefined) throw new Error('MongoDB is not connected');
    const db = this.connection.db;
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('MongoDB did not answer the ping in time')), this.timeoutMs);
    });
    try {
      await Promise.race([db.command({ ping: 1 }), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }
}
