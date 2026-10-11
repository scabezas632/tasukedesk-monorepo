import { randomUUID } from 'node:crypto';
import type { Clock } from '../../kernel/clock.js';
import { isDuplicateKeyOn } from '../persistence/mongo-errors.js';
import type { MigrationDb } from './migration.js';

/** The lock lives in the directory database: one per installation, whatever the number of organization locations. */
export const MIGRATION_LOCK_COLLECTION = 'migration_lock';
export const MIGRATION_LOCK_ID = 'migrations';

export interface MigrationLockOptions {
  /** Who holds the lock (random per runner): only the holder renews or releases it. */
  readonly holder: string;
  /** How long a lease lasts without renewal: an instance that dies while migrating frees the lock after it. */
  readonly leaseMs: number;
  /** How long a runner waits for another instance's migrations before failing the boot. */
  readonly maxWaitMs: number;
  /** Pause between two attempts. */
  readonly pollMs: number;
  wait(ms: number): Promise<void>;
}

export const DEFAULT_MIGRATION_LOCK_OPTIONS = {
  leaseMs: 60_000,
  maxWaitMs: 10 * 60_000,
  pollMs: 1000,
  wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
} as const;

export function migrationLockOptions(options: Partial<MigrationLockOptions> = {}): MigrationLockOptions {
  return { holder: randomUUID(), ...DEFAULT_MIGRATION_LOCK_OPTIONS, ...options };
}

/** Another instance kept the lock for the whole wait: it is still migrating, or it is stuck. */
export class MigrationLockTimeoutError extends Error {
  constructor(waitedMs: number) {
    super(`Another instance held the migration lock for ${waitedMs} ms; start again once it finished (or its lease expired)`);
    this.name = 'MigrationLockTimeoutError';
  }
}

/** The lease expired and another instance took the lock while this one was migrating: nothing more is recorded. */
export class MigrationLockLostError extends Error {
  constructor() {
    super('The migration lock was lost (its lease expired and another instance took it)');
    this.name = 'MigrationLockLostError';
  }
}

interface LockDoc {
  _id: string;
  holder: string;
  acquiredAt: Date;
  leaseExpiresAt: Date;
}

/**
 * A lease in one document of the directory database. Acquiring is one conditional upsert: it matches a free (expired) lease or one of this holder; a lease
 * held by another instance makes the upsert insert a second document with the same `_id`, which the unique `_id` refuses. Leases are compared with the clock
 * of the instance that reads them, so replicas need roughly synchronized clocks (NTP), as for any lease.
 */
export class MigrationLock {
  constructor(
    private readonly db: MigrationDb,
    private readonly clock: Clock,
    private readonly options: MigrationLockOptions,
  ) {}

  private get collection() {
    return this.db.collection<LockDoc>(MIGRATION_LOCK_COLLECTION);
  }

  private leaseFrom(now: Date): Date {
    return new Date(now.getTime() + this.options.leaseMs);
  }

  /** One attempt: true when this holder has the lock now. */
  async tryAcquire(): Promise<boolean> {
    const now = this.clock.now();
    try {
      await this.collection.updateOne(
        { _id: MIGRATION_LOCK_ID, $or: [{ leaseExpiresAt: { $lte: now } }, { holder: this.options.holder }] },
        { $set: { holder: this.options.holder, acquiredAt: now, leaseExpiresAt: this.leaseFrom(now) } },
        { upsert: true },
      );
      return true;
    } catch (error) {
      if (isDuplicateKeyOn(error, '_id')) return false;
      throw error;
    }
  }

  /** Waits for the lock, at most `maxWaitMs`; `onWait` is told once, the first time it has to wait. */
  async acquire(onWait: () => void): Promise<void> {
    const started = this.clock.now().getTime();
    let told = false;
    while (!(await this.tryAcquire())) {
      const waited = this.clock.now().getTime() - started;
      if (waited >= this.options.maxWaitMs) throw new MigrationLockTimeoutError(waited);
      if (!told) onWait();
      told = true;
      await this.options.wait(this.options.pollMs);
    }
  }

  /** Extends the lease; throws when another instance holds the lock now. */
  async renew(): Promise<void> {
    const result = await this.collection.updateOne({ _id: MIGRATION_LOCK_ID, holder: this.options.holder }, { $set: { leaseExpiresAt: this.leaseFrom(this.clock.now()) } });
    if (result.matchedCount === 0) throw new MigrationLockLostError();
  }

  /** Renews the lease every third of it while a long migration runs; the answer stops it. A failed renewal is left to the check before recording. */
  keepAlive(): () => void {
    const timer = setInterval(() => void this.renew().catch(() => undefined), Math.max(1, Math.floor(this.options.leaseMs / 3)));
    timer.unref();
    return () => clearInterval(timer);
  }

  /** Frees the lock if this holder still has it: never another holder's. */
  async release(): Promise<void> {
    await this.collection.deleteOne({ _id: MIGRATION_LOCK_ID, holder: this.options.holder });
  }
}
