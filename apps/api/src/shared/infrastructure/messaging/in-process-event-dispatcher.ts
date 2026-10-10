import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { EventDispatcher } from '../../application/event-dispatcher.js';
import type { EventEnvelope } from '../../application/event-envelope.js';
import type { Inbox } from '../../application/inbox.js';
import { PermanentHandlerError } from '../../application/permanent-handler-error.js';
import type { Clock } from '../../kernel/clock.js';
import { OutboxStatus } from '../persistence/outbox.schema.js';
import type { OutboxDoc, OutboxLastError } from '../persistence/outbox.schema.js';
import type { OutboxMapper } from '../persistence/outbox.mapper.js';
import { fromBinary } from '../persistence/uuid-binary.js';
import { locationKey, TenantLocationError } from '../persistence/tenant-models.js';
import type { DataLocation, TenantModels } from '../persistence/tenant-models.js';
import { TenantIsolationError } from '../persistence/tenant-scoped-collection.js';
import { classifyError, describeError } from '../safe-error-code.js';
import type { EventHandlerRegistry } from './event-handler-registry.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import type { TenantId } from '../../kernel/tenant-id.js';

/** The outbox of one tenant location (ADR-0030 §2), with the key that names the location. */
interface LocatedOutbox {
  readonly location: string;
  readonly outbox: Model<OutboxDoc>;
}

/** Where the dispatcher finds outbox rows: every tenant location, the outbox of each, and the location each tenant lives in. */
export interface OutboxLocations {
  /** The key of every tenant location, the shared one first. */
  all(): Promise<readonly string[]>;
  /** The outbox of one location, ready; throws when that location cannot be served (a bad name, its database unreachable). */
  outboxAt(location: string): Promise<Model<OutboxDoc>>;
  /** The key of the location `tenantId` lives in; throws for a tenant the directory does not know. */
  locationOf(tenantId: TenantId): Promise<string>;
}

/** The outbox of every location of the registry (`TenantModels`): the shared one first, then each database of its own. */
export function outboxLocationsOf(models: TenantModels): OutboxLocations {
  const known = new Map<string, DataLocation>();
  return {
    all: async () => {
      const locations = await models.locations();
      for (const location of locations) known.set(locationKey(location), location);
      return locations.map(locationKey);
    },
    outboxAt: (location) => {
      const found = known.get(location);
      return found === undefined ? Promise.reject(new TenantLocationError('An unknown tenant location')) : models.modelAt<OutboxDoc>(found, 'Outbox');
    },
    locationOf: async (tenantId) => locationKey(await models.locationOf(tenantId)),
  };
}

/** One outbox only, where every tenant lives: a test of the outbox mechanics alone. */
export const singleOutbox = (outbox: Model<OutboxDoc>): OutboxLocations => ({
  all: () => Promise.resolve([locationKey({ kind: 'SHARED' })]),
  outboxAt: () => Promise.resolve(outbox),
  locationOf: () => Promise.resolve(locationKey({ kind: 'SHARED' })),
});

export interface DispatcherConfig {
  /** Events handled per `drain()` call, in each tenant location. */
  readonly batchSize: number;
  /** How long a claim is valid. A worker that dies mid-event loses it after this long. */
  readonly leaseMs: number;
  /** Poll interval when there was nothing to do (the sweeper). Commits wake the loop earlier. */
  readonly idleMs: number;
  readonly backoffBaseMs: number;
  readonly backoffCapMs: number;
}

export const DEFAULT_DISPATCHER_CONFIG: DispatcherConfig = {
  batchSize: 100,
  leaseMs: 30_000,
  idleMs: 1500,
  backoffBaseMs: 1000,
  backoffCapMs: 60_000,
};

export interface DispatcherOptions {
  /** Identifies the claimer in `claimedBy`. */
  readonly workerId: string;
  /** Milliseconds added to a retry delay; injected so tests are deterministic. */
  readonly jitter?: () => number;
}

/**
 * Phase 1 delivery of outbox events (ADR-0021): claims pending rows with the atomic conditional update the
 * Phase 2 relay will use, calls the local handlers through the inbox and marks the row published.
 *
 * State machine of an outbox row:
 *
 *   pending --claim--> claimed --all handlers ok--> published
 *      ^                  |
 *      |  handler failed, attempts < max (nextAttemptAt = now + backoff)
 *      +------------------+
 *                         | handler failed, attempts = max
 *                         v
 *                       failed   (alert; never retried automatically, never deleted)
 *
 * A `claimed` row whose lease expired is claimable again (its worker died), but only while it has attempts left:
 * every claim counts, so a handler that kills its worker cannot loop forever. A reclaim that finds the attempts
 * used up fails the row instead. That claim path plus the poll loop is the sweeper: events committed before a
 * crash (still `pending`) and events abandoned mid-way (`claimed` with an expired lease) are picked up on
 * startup and then every `idleMs`.
 *
 * Failures that retrying cannot fix go to `failed` at once: a row that cannot become a valid envelope (unknown
 * type, payload that breaks its contract, bad ids) and a handler that throws `PermanentHandlerError`.
 *
 * Every handler runs inside the tenant of the row it handles (`TenantContext.run`, ADR-0030): whatever it reads or writes belongs to that tenant. The
 * loop itself runs in no tenant: it claims the rows of every tenant, one tenant location at a time (ADR-0030 §2: the shared database, then each database
 * of its own, each with up to `batchSize` events per drain so that none starves another). A row is delivered only from the location its tenant lives in, so
 * the handlers' effects and the inbox land next to it; a row found anywhere else is failed for good.
 *
 * Guarantees: at-least-once; the inbox makes every handler effect happen once. Order is by event id
 * (UUIDv7, creation time) but NOT guaranteed across retries; handlers tolerate reordering with
 * `aggregateVersion`. Replicas are safe: a claim is one atomic findOneAndUpdate.
 *
 * Phase 2 replaces this class with the RabbitMQ relay behind the same `EventDispatcher` port.
 */
export class InProcessEventDispatcher implements EventDispatcher {
  private readonly logger = new Logger(InProcessEventDispatcher.name);
  private readonly jitter: () => number;
  /**
   * Identity of the loop that is allowed to run, `undefined` while stopped. A flag could not tell a loop that `stop()` ended
   * from the one a `start()` right after it began: the old loop, still winding down, would read "running" again and carry on
   * beside the new one (and `stop()` would wait for it forever). Each loop runs only while it IS the current one.
   */
  private current: symbol | undefined;
  /** Level-triggered wake-up: set by a commit notification, cleared when a poll starts. */
  private dirty = false;
  private loop: Promise<void> | undefined;
  private wake: (() => void) | undefined;

  /** `locations`: the outbox of every tenant location (`outboxLocationsOf`), or `singleOutbox` for a test of the mechanics alone. */
  constructor(
    private readonly locations: OutboxLocations,
    private readonly mapper: OutboxMapper,
    private readonly handlers: EventHandlerRegistry,
    private readonly inbox: Inbox,
    private readonly tenants: TenantContext,
    private readonly clock: Clock,
    private readonly config: DispatcherConfig,
    private readonly options: DispatcherOptions,
  ) {
    this.jitter = options.jitter ?? (() => Math.random() * 500);
  }

  /**
   * Starts the loop. Its first iteration is the startup sweep. It seals the handler registry: handlers must be
   * registered before the first poll, or they would miss the events it delivers.
   */
  start(): void {
    if (this.current !== undefined) return;
    this.handlers.seal();
    const mine = Symbol('dispatcher-loop');
    this.current = mine;
    // A loop that `stop()` is still waiting for ends before this one polls: there is never more than one, and the single
    // wake-up slot has one sleeper.
    this.loop = this.run(mine, this.loop);
  }

  /** Stops claiming and waits for the batch in flight. */
  async stop(): Promise<void> {
    this.current = undefined;
    this.wake?.();
    const loop = this.loop;
    await loop;
    if (this.loop === loop) this.loop = undefined; // a `start()` meanwhile has a loop of its own to keep
  }

  /**
   * A commit happened. Level-triggered: if a poll is in progress (the loop is not asleep) the flag makes the
   * loop poll again instead of sleeping, so a commit that lands after the poll's last claim is not left waiting
   * for `idleMs`.
   */
  nudge(): void {
    this.dirty = true;
    this.wake?.();
  }

  /**
   * Handles up to `batchSize` due events of each tenant location. Returns how many it claimed. Also callable without `start()`. A location that cannot be
   * served (its database unreachable, a name this code refuses) is logged by the error's name and code only, and the others are still served.
   */
  async drain(): Promise<number> {
    let handled = 0;
    for (const location of await this.locations.all()) handled += await this.drainLocation(location);
    return handled;
  }

  /** The rows of one location it claimed, those claimed before the location failed included: a failure mid-drain is logged, never thrown. */
  private async drainLocation(location: string): Promise<number> {
    let claimed = 0;
    try {
      const located: LocatedOutbox = { location, outbox: await this.locations.outboxAt(location) };
      await this.failExhaustedLeases(located.outbox);
      while (claimed < this.config.batchSize) {
        const doc = await this.claimNext(located.outbox);
        if (doc === null) break;
        claimed += 1;
        await this.dispatchOne(located, doc);
      }
    } catch (error) {
      this.logger.error(`outbox_location_failed ${describeError(error)}`);
    }
    return claimed;
  }

  private async run(mine: symbol, previous: Promise<void> | undefined): Promise<void> {
    if (previous !== undefined) await previous; // no await otherwise: the startup sweep begins as `start()` is called
    while (this.current === mine) {
      this.dirty = false;
      let handled = 0;
      try {
        handled = await this.drain();
      } catch (error) {
        // Mongo unavailable or similar: log once per tick (name and code only) and keep polling.
        this.logger.error(`outbox_dispatch_tick_failed ${describeError(error)}`);
      }
      if (handled === 0 && this.current === mine && !this.dirty) await this.sleepUntilWoken(this.config.idleMs);
    }
  }

  private sleepUntilWoken(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        this.wake = undefined;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wake = done;
    });
  }

  /** Rows whose worker died on their last allowed attempt: reclaiming them would run the handler once more. */
  private async failExhaustedLeases(outbox: Model<OutboxDoc>): Promise<void> {
    for (let failed = 0; failed < this.config.batchSize; failed += 1) {
      const doc = await outbox
        .findOneAndUpdate(
          { status: OutboxStatus.CLAIMED, leaseExpiresAt: { $lte: this.clock.now() }, $expr: { $gte: ['$attempts', '$maxAttempts'] } },
          { $set: { status: OutboxStatus.FAILED, leaseExpiresAt: null, lastError: LEASE_EXHAUSTED } },
          { sort: { _id: 1 }, returnDocument: 'after', lean: true },
        )
        .exec();
      if (doc === null) return;
      this.logger.error(`outbox_event_failed eventId=${eventIdOf(doc)} type=${typeOf(doc)} attempts=${doc.attempts} error=${LEASE_EXHAUSTED.name} errorCode=${LEASE_EXHAUSTED.code}`);
    }
  }

  /** Atomic claim with a lease; it also reclaims rows whose previous worker died, while they have attempts left. */
  private claimNext(outbox: Model<OutboxDoc>): Promise<OutboxDoc | null> {
    const now = this.clock.now();
    return outbox
      .findOneAndUpdate(
        {
          $or: [
            { status: OutboxStatus.PENDING, nextAttemptAt: { $lte: now } },
            { status: OutboxStatus.CLAIMED, leaseExpiresAt: { $lte: now }, $expr: { $lt: ['$attempts', '$maxAttempts'] } },
          ],
        },
        {
          $set: {
            status: OutboxStatus.CLAIMED,
            claimedBy: this.options.workerId,
            leaseExpiresAt: new Date(now.getTime() + this.config.leaseMs),
          },
          $inc: { attempts: 1 },
        },
        { sort: { _id: 1 }, returnDocument: 'after', lean: true }, // UUIDv7 ids sort by creation time
      )
      .exec();
  }

  private async dispatchOne({ location, outbox }: LocatedOutbox, doc: OutboxDoc): Promise<void> {
    let envelope: EventEnvelope;
    try {
      envelope = this.mapper.toEnvelope(doc);
    } catch (error) {
      await this.failForGood(outbox, doc, error); // poison: no retry can repair the row
      return;
    }
    try {
      const delivered = envelope; // narrowed for the closure
      // ADR-0030 §2: the effects and the inbox of an event land in the location of its tenant, which must be the row's own.
      if ((await this.locations.locationOf(delivered.tenantId)) !== location) throw new TenantIsolationError('An outbox row outside the location of its tenant');
      await this.tenants.run(delivered.tenantId, async () => {
        for (const handler of this.handlers.handlersFor(delivered.type)) {
          await this.inbox.runOnce(handler.consumer, delivered, () => handler.handle(delivered));
        }
      });
      // A crash right here redelivers the event on the next claim: the inbox absorbs it.
      // Only this claim (worker AND attempt) may publish. A slow but live worker also wins over a sweeper that
      // failed the row for an expired last-attempt lease: its handler did finish, so `published` is the truth.
      await outbox.updateOne(
        {
          _id: doc._id,
          claimedBy: this.options.workerId,
          attempts: doc.attempts,
          $or: [{ status: OutboxStatus.CLAIMED }, { status: OutboxStatus.FAILED, 'lastError.code': LEASE_EXHAUSTED_CODE }],
        },
        { $set: { status: OutboxStatus.PUBLISHED, publishedAt: this.clock.now(), leaseExpiresAt: null, lastError: null } },
      );
    } catch (error) {
      // A row in the wrong location, or of a tenant the directory does not know, cannot be repaired by a retry either.
      if (error instanceof PermanentHandlerError || error instanceof TenantIsolationError || error instanceof TenantLocationError) await this.failForGood(outbox, doc, error);
      else await this.recordFailure(outbox, doc, error);
    }
  }

  /** `failed` is terminal: alert on failed > 0. Only ids and the classification are logged and stored. */
  private async failForGood(outbox: Model<OutboxDoc>, doc: OutboxDoc, error: unknown): Promise<void> {
    await outbox.updateOne(this.mine(doc), { $set: { status: OutboxStatus.FAILED, lastError: classifyError(error), leaseExpiresAt: null } });
    this.logger.error(`outbox_event_failed eventId=${eventIdOf(doc)} type=${typeOf(doc)} attempts=${doc.attempts} ${describeError(error)}`);
  }

  private async recordFailure(outbox: Model<OutboxDoc>, doc: OutboxDoc, error: unknown): Promise<void> {
    if (doc.attempts >= doc.maxAttempts) {
      await this.failForGood(outbox, doc, error);
      return;
    }
    const delay = Math.min(this.config.backoffCapMs, this.config.backoffBaseMs * 2 ** (doc.attempts - 1)) + this.jitter();
    await outbox.updateOne(this.mine(doc), {
      $set: {
        status: OutboxStatus.PENDING,
        nextAttemptAt: new Date(this.clock.now().getTime() + delay),
        lastError: classifyError(error),
        claimedBy: null,
        leaseExpiresAt: null,
      },
    });
    this.logger.warn(`outbox_dispatch_retry_scheduled eventId=${eventIdOf(doc)} type=${typeOf(doc)} attempts=${doc.attempts} ${describeError(error)}`);
  }

  /** Filter that only matches while this worker still holds this very claim (worker and attempt number). */
  private mine(doc: OutboxDoc) {
    return { _id: doc._id, status: OutboxStatus.CLAIMED, claimedBy: this.options.workerId, attempts: doc.attempts };
  }
}

const LEASE_EXHAUSTED_CODE = 'MAX_ATTEMPTS_EXHAUSTED';
const LEASE_EXHAUSTED: OutboxLastError = { name: 'LeaseExpired', code: LEASE_EXHAUSTED_CODE };

const eventIdOf = (doc: OutboxDoc): string => fromBinary(doc._id);

// A poison row is untrusted input: its type is logged only when it has the shape of an event type.
function typeOf(doc: OutboxDoc): string {
  return typeof doc.type === 'string' && /^[a-z0-9][a-z0-9.-]{0,99}$/.test(doc.type) ? doc.type : 'unknown';
}
