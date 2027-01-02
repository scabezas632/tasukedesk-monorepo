import { Schema } from 'mongoose';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { CLAIM_STALE_MS } from '../../application/ports/slack-threads.js';
import type { OpenSlackThread, SlackThreads, ThreadClaim } from '../../application/ports/slack-threads.js';

export const SLACK_THREADS_COLLECTION = 'slack_threads';

/**
 * The Slack thread of a ticket in a channel (`slackThreadTs` of docs/03, kept by the Slack context instead of the ticket so that ticketing knows nothing of
 * Slack and a post never conflicts with an agent's change of the ticket). While it is being opened `ts` is null and `claimant` says by whom. Ids only.
 */
export interface SlackThreadDoc {
  tenantId: Binary;
  ticketId: Binary;
  channelId: string;
  ts: string | null;
  claimant: string | null;
  claimedAt: Date | null;
  uncertainAt?: Date | null;
  openedAt: Date | null;
  /** ADR-0138 §4: `DUE` while the thread owes its description, `TAKEN` while a run is posting it; absent on threads opened before it existed. */
  description?: 'DUE' | 'TAKEN' | null;
  /** ADR-0191 §7: set on every thread of a ticket whose copies are being removed. The row stays, so that the thread is not opened again. */
  closedAt?: Date | null;
  /** Nothing of ours is left in this one. */
  removedAt?: Date | null;
}

export const SlackThreadSchema = new Schema<SlackThreadDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    channelId: { type: String, required: true },
    ts: { type: String, default: null },
    claimant: { type: String, default: null },
    claimedAt: { type: Date, default: null },
    uncertainAt: { type: Date, default: null },
    openedAt: { type: Date, default: null },
    description: { type: String, enum: ['DUE', 'TAKEN'], default: null },
    closedAt: { type: Date, default: null },
    removedAt: { type: Date, default: null },
  },
  { collection: SLACK_THREADS_COLLECTION, versionKey: false, timestamps: false },
);
// One thread per ticket and channel in an organization: the unique key is what makes two concurrent openings impossible.
SlackThreadSchema.index({ tenantId: 1, ticketId: 1, channelId: 1 }, { unique: true });
// SP-19: a message in a thread names its channel and parent ts; this finds the ticket. Only open threads have a ts.
SlackThreadSchema.index({ tenantId: 1, channelId: 1, ts: 1 }, { partialFilterExpression: { ts: { $type: 'string' } } });

/** `SlackThreads` behind the tenant chokepoint. A claim is an upsert that only inserts, or a conditional take-over of a stale claim; no unit of work. */
export class MongoSlackThreads implements SlackThreads {
  constructor(private readonly threads: TenantScopedCollection<SlackThreadDoc>) {}

  async find(ticketId: string, channelId: string): Promise<string | undefined> {
    return (await this.threads.findOne({ ticketId: toBinary(ticketId), channelId, closedAt: null }))?.ts ?? undefined;
  }

  /** Served by the unique `tenantId + ticketId + channelId` index; ids only. */
  async threadsOf(ticketId: string): Promise<readonly OpenSlackThread[]> {
    const docs = await this.threads.find({ ticketId: toBinary(ticketId), ts: { $type: 'string' }, closedAt: null });
    return docs.flatMap((doc) => (doc.ts ? [{ channelId: doc.channelId, ts: doc.ts }] : []));
  }

  /** Asked for every message of a connected channel that answers a thread. The filter repeats the type its index is partial by: without it the index does not serve it. */
  async ticketAt(channelId: string, ts: string): Promise<string | undefined> {
    const doc = await this.threads.findOne({ channelId, ts: { $eq: ts, $type: 'string' }, closedAt: null });
    return doc === null ? undefined : fromBinary(doc.ticketId);
  }

  async claim(ticketId: string, channelId: string, claimant: string, now: Date): Promise<ThreadClaim> {
    const key = { ticketId: toBinary(ticketId), channelId };
    // Any channel of the ticket: a late update must not open a thread where there was none.
    if ((await this.threads.findOne({ ticketId: key.ticketId, closedAt: { $type: 'date' } })) !== null) return { kind: 'REMOVED' };
    try {
      await this.threads.updateOne(key, { $setOnInsert: { ts: null, claimant, claimedAt: now, openedAt: null } }, { upsert: true });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error; // a concurrent claim inserted it first: read it below
    }
    const doc = await this.threads.findOne(key);
    if (doc?.ts) return { kind: 'READY', ts: doc.ts };
    // The claimant's own claim (just inserted, or claimed again by a redelivered run) restarts its minute, as a take-over of a stale one does.
    const taken = await this.threads.findOneAndUpdate(
      { ...key, ts: null, closedAt: null, $or: [{ claimant }, { claimedAt: { $lte: new Date(now.getTime() - CLAIM_STALE_MS) } }] },
      { $set: { claimant, claimedAt: now } },
    );
    if (taken === null) return { kind: 'BUSY' };
    return taken.uncertainAt ? { kind: 'CLAIMED', uncertainSince: taken.uncertainAt } : { kind: 'CLAIMED' };
  }

  async complete(ticketId: string, channelId: string, claimant: string, ts: string, now: Date, options: { readonly descriptionDue?: boolean } = {}): Promise<boolean> {
    const done = await this.threads.updateOne(
      { ticketId: toBinary(ticketId), channelId, claimant, ts: null, closedAt: null },
      { $set: { ts, claimant: null, claimedAt: null, uncertainAt: null, openedAt: now, description: options.descriptionDue === true ? 'DUE' : null } },
    );
    return done.matchedCount === 1;
  }

  /** One conditional update: of any number of runs, exactly one finds the thread `DUE` and flips it. */
  async takeDescription(ticketId: string, channelId: string): Promise<boolean> {
    const taken = await this.threads.findOneAndUpdate({ ticketId: toBinary(ticketId), channelId, description: 'DUE' }, { $set: { description: 'TAKEN' } });
    return taken !== null;
  }

  async close(ticketId: string, now: Date): Promise<void> {
    await this.threads.updateMany({ ticketId: toBinary(ticketId), closedAt: null }, { $set: { closedAt: now, description: null } });
  }

  async removed(ticketId: string, channelId: string, now: Date): Promise<void> {
    await this.threads.updateOne({ ticketId: toBinary(ticketId), channelId }, { $set: { removedAt: now } });
  }

  async restoreDescription(ticketId: string, channelId: string): Promise<void> {
    await this.threads.updateOne({ ticketId: toBinary(ticketId), channelId, description: 'TAKEN' }, { $set: { description: 'DUE' } });
  }

  async uncertain(ticketId: string, channelId: string, _claimant: string, now: Date): Promise<void> {
    // Not by claimant: a run whose claim was taken over while it posted must still leave the mark for the run holding it now.
    await this.threads.updateOne({ ticketId: toBinary(ticketId), channelId, ts: null, $or: [{ uncertainAt: null }, { uncertainAt: { $gt: now } }] }, { $set: { uncertainAt: now } });
  }

  async abandon(ticketId: string, channelId: string, claimant: string): Promise<void> {
    await this.threads.deleteOne({ ticketId: toBinary(ticketId), channelId, claimant, ts: null });
  }
}
