import { Schema } from 'mongoose';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SentDirectMessage, SlackDirectMessages } from '../../application/ports/slack-direct-messages.js';

export const SLACK_DIRECT_MESSAGES_COLLECTION = 'slack_direct_messages';

/** A direct message of the bot about a ticket (ADR-0191 S10): ids only. */
export interface SlackDirectMessageDoc {
  tenantId: Binary;
  ticketId: Binary;
  channelId: string;
  ts: string;
  sentAt: Date;
}

export const SlackDirectMessageSchema = new Schema<SlackDirectMessageDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    channelId: { type: String, required: true },
    ts: { type: String, required: true },
    sentAt: { type: Date, required: true },
  },
  { collection: SLACK_DIRECT_MESSAGES_COLLECTION, versionKey: false, timestamps: false },
);
SlackDirectMessageSchema.index({ tenantId: 1, ticketId: 1, channelId: 1, ts: 1 }, { unique: true });

/** `SlackDirectMessages` behind the tenant chokepoint. */
export class MongoSlackDirectMessages implements SlackDirectMessages {
  constructor(private readonly messages: TenantScopedCollection<SlackDirectMessageDoc>) {}

  async record(message: SentDirectMessage, sentAt: Date): Promise<void> {
    try {
      await this.messages.updateOne(keyOf(message), { $setOnInsert: { sentAt } }, { upsert: true });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }

  async ofTickets(ticketIds: readonly string[]): Promise<readonly SentDirectMessage[]> {
    if (ticketIds.length === 0) return [];
    const docs = await this.messages.find({ ticketId: { $in: ticketIds.map(toBinary) } });
    return docs.map(({ ticketId, channelId, ts }) => ({ ticketId: fromBinary(ticketId), channelId, ts }));
  }

  async forget(message: SentDirectMessage): Promise<void> {
    await this.messages.deleteOne(keyOf(message));
  }
}

const keyOf = ({ ticketId, channelId, ts }: SentDirectMessage) => ({ ticketId: toBinary(ticketId), channelId, ts });
