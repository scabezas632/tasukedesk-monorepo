import type { Connection } from 'mongoose';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { ConnectionLease } from './slack-connection.supervisor.js';

/** The lease lives in the directory database: one Socket Mode connection per installation (ADR-0054 §4), whatever the number of organizations. */
export const SLACK_CONNECTION_LEASE_COLLECTION = 'slack_connection_lease';
const LEASE_ID = 'socket-mode';

interface LeaseDoc {
  _id: string;
  holder: string;
  leaseExpiresAt: Date;
}

/**
 * A lease in one document of the directory database, the pattern of the scheduler's claims and of the migration lock: acquiring is one conditional upsert
 * that matches an expired lease or one of this holder; a lease held by another replica makes the upsert insert a second document with the same `_id`, which
 * the unique `_id` refuses. Replicas compare leases with their own clocks, so they need roughly synchronized clocks (NTP), as for any lease.
 */
export class MongoSlackConnectionLease implements ConnectionLease {
  constructor(private readonly directory: Connection) {}

  private get leases() {
    return this.directory.collection<LeaseDoc>(SLACK_CONNECTION_LEASE_COLLECTION);
  }

  async acquire(holder: string, now: Date, ttlMs: number): Promise<boolean> {
    try {
      await this.leases.updateOne(
        { _id: LEASE_ID, $or: [{ leaseExpiresAt: { $lte: now } }, { holder }] },
        { $set: { holder, leaseExpiresAt: new Date(now.getTime() + ttlMs) } },
        { upsert: true },
      );
      return true;
    } catch (error) {
      if (isDuplicateKeyOn(error, '_id')) return false;
      throw error;
    }
  }

  async release(holder: string): Promise<void> {
    await this.leases.deleteOne({ _id: LEASE_ID, holder });
  }
}
