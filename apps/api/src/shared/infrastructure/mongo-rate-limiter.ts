import { createHash } from 'node:crypto';
import { Schema } from 'mongoose';
import type { Model } from 'mongoose';
import type { RateLimitDecision, RateLimiter } from '../application/rate-limiter.js';
import type { Clock } from '../kernel/clock.js';
import { isDuplicateKeyOn } from './persistence/mongo-errors.js';

/** One window of one client of one limiter. The id is a digest: no address, agent or client id is kept in the clear. */
export interface RateLimitWindowDoc {
  _id: string;
  count: number;
  /** When the window is over; the TTL index drops the document once it is. */
  endsAt: Date;
  /** Whether the last request counted was let through (written by the same update that counted it, and read back from it). */
  allowed: boolean;
}

/** The collection of every shared limiter (`rate_limit_windows`, the directory database: the counts belong to no organization). */
export const RateLimitWindowSchema = new Schema<RateLimitWindowDoc>(
  { _id: { type: String, required: true }, count: { type: Number, required: true }, endsAt: { type: Date, required: true }, allowed: { type: Boolean, required: true } },
  { collection: 'rate_limit_windows', versionKey: false, autoIndex: true },
);
// A window that is over is worth nothing: Mongo drops it (its TTL monitor runs about once a minute; a window it has not dropped yet is treated as over anyway).
RateLimitWindowSchema.index({ endsAt: 1 }, { expireAfterSeconds: 0 });

export interface MongoRateLimiterOptions {
  /** Which limiter this is: two limiters never count each other's keys. */
  readonly name: string;
  /** Requests a client may make in one window. */
  readonly limit: number;
  /** Length of the window, in whole seconds. */
  readonly windowSeconds: number;
}

/**
 * The `RateLimiter` shared by every replica (ADR-0103 §8, «respaldado en Mongo, en línea con el planificador»): the same fixed window per client as
 * `InMemoryRateLimiter`, counted from the client's first request of the window and not extended by refusals, kept in one document per client and limiter. Each
 * request is ONE conditional `findOneAndUpdate` (an update pipeline over the window as it was, with upsert), so a burst that starts together, on one replica or
 * many, cannot get past the limit between a check and a count. Time comes from the injected `Clock`. The same honest limit as the in-memory one: up to twice the
 * limit across the edge of two windows.
 */
export class MongoRateLimiter implements RateLimiter {
  constructor(
    private readonly windows: Model<RateLimitWindowDoc>,
    private readonly clock: Clock,
    private readonly options: MongoRateLimiterOptions,
  ) {
    if (!Number.isSafeInteger(options.limit) || options.limit < 1) throw new RangeError('The limit of a rate limiter is a whole number of at least 1');
    if (!Number.isSafeInteger(options.windowSeconds) || options.windowSeconds < 1) throw new RangeError('The window of a rate limiter is a whole number of seconds, at least 1');
    if (options.name === '' || options.name.includes(':')) throw new RangeError('A rate limiter has a name without a colon');
  }

  async consume(key: string): Promise<RateLimitDecision> {
    try {
      return await this.count(key);
    } catch (error) {
      // Two first requests of a client raced to create its window: the second one counts on the window the first created.
      if (isDuplicateKeyOn(error, '_id')) return this.count(key);
      throw error;
    }
  }

  async refund(key: string): Promise<void> {
    await this.windows.updateOne({ _id: this.idOf(key), endsAt: { $gt: this.clock.now() }, count: { $gt: 0 } }, { $inc: { count: -1 } }).exec();
  }

  private async count(key: string): Promise<RateLimitDecision> {
    const now = this.clock.now();
    const live = { $gt: ['$endsAt', now] }; // a window that does not exist yet (no `endsAt`) is not live either
    const window = await this.windows
      .findOneAndUpdate(
        { _id: this.idOf(key) },
        [
          {
            // Every expression of one stage reads the window as it was before this request.
            $set: {
              allowed: { $or: [{ $not: [live] }, { $lt: ['$count', this.options.limit] }] },
              count: { $cond: [live, { $min: [{ $add: ['$count', 1] }, this.options.limit] }, 1] },
              endsAt: { $cond: [live, '$endsAt', new Date(now.getTime() + this.options.windowSeconds * 1000)] },
            },
          },
        ],
        { upsert: true, returnDocument: 'after', projection: { allowed: 1, endsAt: 1 }, updatePipeline: true },
      )
      .lean<{ allowed: boolean; endsAt: Date }>()
      .exec();
    if (window === null) throw new Error('A rate limit window was not written'); // cannot happen: an upsert answers the document after it
    if (window.allowed) return { allowed: true, retryAfterSeconds: 0 };
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((window.endsAt.getTime() - now.getTime()) / 1000)) };
  }

  private idOf(key: string): string {
    return createHash('sha256').update(`${this.options.name}:${key}`).digest('hex');
  }
}
