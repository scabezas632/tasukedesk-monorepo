import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SlackThreadOrder } from '../../application/ports/slack-threads.js';

export const SLACK_THREAD_CURSORS_COLLECTION = 'slack_thread_cursors';

/** How far the numbered events of one ticket's thread reached the thread consumer (D32). Ids and numbers only. */
export interface SlackThreadCursorDoc {
  tenantId: Binary;
  ticketId: Binary;
  /** Every number from 1 to this one was acknowledged or given up. */
  settled: number;
  /** Numbers acknowledged beyond `settled`: they wait for the ones missing before them. */
  ahead: number[];
}

export const SlackThreadCursorSchema = new Schema<SlackThreadCursorDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    settled: { type: Number, required: true },
    ahead: { type: [Number], required: true },
  },
  { collection: SLACK_THREAD_CURSORS_COLLECTION, versionKey: false, timestamps: false },
);
SlackThreadCursorSchema.index({ tenantId: 1, ticketId: 1 }, { unique: true });

/** The settled number of a cursor, carried through the numbers acknowledged right after it. */
const contiguous = (doc: Pick<SlackThreadCursorDoc, 'settled' | 'ahead'>): number => {
  const ahead = new Set(doc.ahead);
  let settled = doc.settled;
  while (ahead.has(settled + 1)) settled += 1;
  return settled;
};

/**
 * `SlackThreadOrder` behind the tenant chokepoint: one cursor per (tenant, ticket). An acknowledgement is an atomic `$addToSet` that answers the cursor,
 * then a `$max` of the settled number with a `$pull` of what it covers: inside the consumer's inbox transaction, two consumers acknowledging numbers of
 * one ticket conflict and MongoDB re-runs one after the other, and `$max` never moves the cursor back. The check that decides whether a number may post
 * reads the PRIMARY explicitly: with Atlas secondaries, a read elsewhere could miss an acknowledgement the primary already has and hold a post back.
 */
export class MongoSlackThreadOrder implements SlackThreadOrder {
  constructor(private readonly cursors: TenantScopedCollection<SlackThreadCursorDoc>) {}

  async acknowledge(ticketId: string, number: number): Promise<void> {
    const cursor = await this.cursors.findOneAndUpdate({ ticketId: toBinary(ticketId) }, { $addToSet: { ahead: number }, $setOnInsert: { settled: 0 } }, { upsert: true });
    if (cursor !== null) await this.settle(ticketId, cursor);
  }

  async settledThrough(ticketId: string): Promise<number> {
    const cursor = await this.cursors.findOne({ ticketId: toBinary(ticketId) }, { readPreference: 'primary' });
    return cursor === null ? 0 : contiguous(cursor);
  }

  async giveUpThrough(ticketId: string, number: number): Promise<void> {
    const cursor = await this.cursors.findOneAndUpdate({ ticketId: toBinary(ticketId) }, { $max: { settled: number }, $setOnInsert: { ahead: [] } }, { upsert: true });
    if (cursor !== null) await this.settle(ticketId, cursor);
  }

  private async settle(ticketId: string, cursor: SlackThreadCursorDoc): Promise<void> {
    const settled = contiguous(cursor);
    if (settled === cursor.settled && cursor.ahead.every((number) => number > settled)) return;
    await this.cursors.updateOne({ ticketId: toBinary(ticketId) }, { $max: { settled }, $pull: { ahead: { $lte: settled } } });
  }
}
