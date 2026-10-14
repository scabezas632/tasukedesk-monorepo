import { Schema } from 'mongoose';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SlackEnvelopeInbox } from '../inbound/slack-inbound-ports.js';

export const SLACK_INBOX_COLLECTION = 'slack_inbox';
/** A day: Slack redelivers an unacknowledged envelope within minutes; the key is only kept for that. */
export const SLACK_INBOX_RETENTION_SECONDS = 86_400;

/** One envelope taken (ADR-0054 §1): its key only (`event:<event_id>` or `envelope:<envelope_id>`), never what it carried. */
export interface SlackInboxDoc {
  tenantId: Binary;
  key: string;
  receivedAt: Date;
}

export const SlackInboxSchema = new Schema<SlackInboxDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true },
    receivedAt: { type: Date, required: true },
  },
  { collection: SLACK_INBOX_COLLECTION, versionKey: false, timestamps: false },
);
// The unique key is what makes a redelivered envelope (or two connections during a hand-over, ADR-0054 §4) a no-op.
SlackInboxSchema.index({ tenantId: 1, key: 1 }, { unique: true });
SlackInboxSchema.index({ receivedAt: 1 }, { expireAfterSeconds: SLACK_INBOX_RETENTION_SECONDS });

/** `SlackEnvelopeInbox` behind the tenant chokepoint: an insert, and a duplicate key is a redelivery. */
export class MongoSlackEnvelopeInbox implements SlackEnvelopeInbox {
  constructor(private readonly inbox: TenantScopedCollection<SlackInboxDoc>) {}

  async firstDelivery(key: string, now: Date): Promise<boolean> {
    try {
      await this.inbox.create([{ key, receivedAt: now }]);
      return true;
    } catch (error) {
      if (isDuplicateKey(error)) return false;
      throw error;
    }
  }

  async forget(key: string): Promise<void> {
    await this.inbox.deleteOne({ key });
  }
}
