import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { EventDispatcher } from '../../application/event-dispatcher.js';
import type { Inbox } from '../../application/inbox.js';
import type { Clock } from '../../kernel/clock.js';
import { OutboxStatus } from '../persistence/outbox.schema.js';
import type { OutboxDoc, OutboxLastError } from '../persistence/outbox.schema.js';
import type { OutboxMapper } from '../persistence/outbox.mapper.js';
import { fromBinary } from '../persistence/uuid-binary.js';
import { safeErrorCode } from '../safe-error-code.js';
import type { EventHandlerRegistry } from './event-handler-registry.js';

export interface DispatcherConfig {
  /** Events handled per `drain()` call. */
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
 * A `claimed` row whose lease expired is claimable again (its worker died). That claim path plus the
 * poll loop is the sweeper: events committed before a crash (still `pending`) and events abandoned mid-way
 * (`claimed` with an expired lease) are picked up on startup and then every `idleMs`.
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
  private running = false;
  private loop: Promise<void> | undefined;
  private wake: (() => void) | undefined;

  constructor(
    private readonly outbox: Model<OutboxDoc>,
    private readonly mapper: OutboxMapper,
    private readonly handlers: EventHandlerRegistry,
    private readonly inbox: Inbox,
    private readonly clock: Clock,
    private readonly config: DispatcherConfig,
    private readonly options: DispatcherOptions,
  ) {
    this.jitter = options.jitter ?? (() => Math.random() * 500);
  }

  /** Starts the loop. Its first iteration is the startup sweep. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.loop = this.run();
  }

  /** Stops claiming and waits for the batch in flight. */
  async stop(): Promise<void> {
    this.running = false;
    this.wake?.();
    await this.loop;
    this.loop = undefined;
  }

  nudge(): void {
    this.wake?.();
  }

  /** Handles up to `batchSize` due events. Returns how many it claimed. Also callable without `start()`. */
  async drain(): Promise<number> {
    let handled = 0;
    while (handled < this.config.batchSize) {
      const doc = await this.claimNext();
      if (doc === null) break;
      await this.dispatchOne(doc);
      handled += 1;
    }
    return handled;
  }

  private async run(): Promise<void> {
    while (this.running) {
      let handled = 0;
      try {
        handled = await this.drain();
      } catch (error) {
        // Mongo unavailable or similar: log once per tick (name and code only) and keep polling.
        this.logger.error(`outbox_dispatch_tick_failed ${describe(error)}`);
      }
      if (handled === 0 && this.running) await this.sleepUntilWoken(this.config.idleMs);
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

  /** Atomic claim with a lease; it also reclaims rows whose previous worker died. */
  private claimNext(): Promise<OutboxDoc | null> {
    const now = this.clock.now();
    return this.outbox
      .findOneAndUpdate(
        {
          $or: [
            { status: OutboxStatus.PENDING, nextAttemptAt: { $lte: now } },
            { status: OutboxStatus.CLAIMED, leaseExpiresAt: { $lte: now } },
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

  private async dispatchOne(doc: OutboxDoc): Promise<void> {
    const envelope = this.mapper.toEnvelope(doc);
    try {
      for (const handler of this.handlers.handlersFor(envelope.type)) {
        await this.inbox.runOnce(handler.consumer, envelope, () => handler.handle(envelope));
      }
      // A crash right here redelivers the event on the next claim: the inbox absorbs it.
      await this.outbox.updateOne(
        { _id: doc._id, status: OutboxStatus.CLAIMED, claimedBy: this.options.workerId },
        { $set: { status: OutboxStatus.PUBLISHED, publishedAt: this.clock.now(), leaseExpiresAt: null, lastError: null } },
      );
    } catch (error) {
      await this.recordFailure(doc, envelope.type, error);
    }
  }

  private async recordFailure(doc: OutboxDoc, type: string, error: unknown): Promise<void> {
    const lastError = sanitize(error);
    const eventId = fromBinary(doc._id);
    const mine = { _id: doc._id, status: OutboxStatus.CLAIMED, claimedBy: this.options.workerId };

    if (doc.attempts >= doc.maxAttempts) {
      await this.outbox.updateOne(mine, { $set: { status: OutboxStatus.FAILED, lastError, leaseExpiresAt: null } });
      // Alert on failed > 0. Only ids and the classification: the message of a third-party error can echo values.
      this.logger.error(`outbox_event_failed eventId=${eventId} type=${type} attempts=${doc.attempts} ${describe(error)}`);
      return;
    }
    const delay = Math.min(this.config.backoffCapMs, this.config.backoffBaseMs * 2 ** (doc.attempts - 1)) + this.jitter();
    await this.outbox.updateOne(mine, {
      $set: {
        status: OutboxStatus.PENDING,
        nextAttemptAt: new Date(this.clock.now().getTime() + delay),
        lastError,
        claimedBy: null,
        leaseExpiresAt: null,
      },
    });
    this.logger.warn(`outbox_dispatch_retry_scheduled eventId=${eventId} type=${type} attempts=${doc.attempts} ${describe(error)}`);
  }
}

function sanitize(error: unknown): OutboxLastError {
  const code = safeErrorCode(error);
  return { name: error instanceof Error ? error.name : 'NonError', ...(code !== undefined && { code }) };
}

function describe(error: unknown): string {
  const { name, code } = sanitize(error);
  return `error=${name}${code === undefined ? '' : ` errorCode=${code}`}`;
}
