import { Schema } from 'mongoose';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { CLAIM_STALE_MS } from '../../application/post-slack-thread-update.js';
import type { SlackThreads, ThreadClaim } from '../../application/ports/slack-threads.js';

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
  openedAt: Date | null;
}

export const SlackThreadSchema = new Schema<SlackThreadDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    channelId: { type: String, required: true },
    ts: { type: String, default: null },
    claimant: { type: String, default: null },
    claimedAt: { type: Date, default: null },
    openedAt: { type: Date, default: null },
  },
  { collection: SLACK_THREADS_COLLECTION, versionKey: false, timestamps: false },
);
// One thread per ticket and channel in an organization: the unique key is what makes two concurrent openings impossible.
SlackThreadSchema.index({ tenantId: 1, ticketId: 1, channelId: 1 }, { unique: true });

/** `SlackThreads` behind the tenant chokepoint. A claim is an upsert that only inserts, or a conditional take-over of a stale claim; no unit of work. */
export class MongoSlackThreads implements SlackThreads {
  constructor(private readonly threads: TenantScopedCollection<SlackThreadDoc>) {}

  async find(ticketId: string, channelId: string): Promise<string | undefined> {
    return (await this.threads.findOne({ ticketId: toBinary(ticketId), channelId }))?.ts ?? undefined;
  }

  async latestElsewhere(ticketId: string, channelId: string): Promise<{ readonly channelId: string; readonly ts: string } | undefined> {
    const [doc] = await this.threads.find({ ticketId: toBinary(ticketId), channelId: { $ne: channelId }, ts: { $type: 'string' } }, { sort: { openedAt: -1 }, limit: 1 });
    return doc?.ts === undefined || doc.ts === null ? undefined : { channelId: doc.channelId, ts: doc.ts };
  }

  async claim(ticketId: string, channelId: string, claimant: string, now: Date): Promise<ThreadClaim> {
    const key = { ticketId: toBinary(ticketId), channelId };
    try {
      await this.threads.updateOne(key, { $setOnInsert: { ts: null, claimant, claimedAt: now, openedAt: null } }, { upsert: true });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error; // a concurrent claim inserted it first: read it below
    }
    const doc = await this.threads.findOne(key);
    if (doc?.ts) return { kind: 'READY', ts: doc.ts };
    if (doc?.claimant === claimant) return { kind: 'CLAIMED' };
    const taken = await this.threads.updateOne(
      { ...key, ts: null, $or: [{ claimant }, { claimedAt: { $lte: new Date(now.getTime() - CLAIM_STALE_MS) } }] },
      { $set: { claimant, claimedAt: now } },
    );
    return taken.matchedCount === 1 ? { kind: 'CLAIMED' } : { kind: 'BUSY' };
  }

  async complete(ticketId: string, channelId: string, claimant: string, ts: string, now: Date): Promise<void> {
    await this.threads.updateOne({ ticketId: toBinary(ticketId), channelId, claimant, ts: null }, { $set: { ts, claimant: null, claimedAt: null, openedAt: now } });
  }

  async abandon(ticketId: string, channelId: string, claimant: string): Promise<void> {
    await this.threads.deleteOne({ ticketId: toBinary(ticketId), channelId, claimant, ts: null });
  }
}
