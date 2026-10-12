import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { IntakeFailureStore } from '../../application/ports/intake-failure.store.js';

export const EMAIL_INTAKE_FAILURES_COLLECTION = 'email_intake_failures';
/** How long the failures of one message are remembered: far longer than the attempts take (a few polls). */
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

export interface EmailIntakeFailureDoc {
  tenantId: Binary;
  mailboxId: string;
  /** The provider's id of the message: ids only, never its content. */
  providerMessageId: string;
  attempts: number;
  /** When the first failure of the message was: quarantine waits for the attempts to span a minimum time. */
  since: Date;
  expiresAt: Date;
}

export const EmailIntakeFailureSchema = new Schema<EmailIntakeFailureDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    mailboxId: { type: String, required: true },
    providerMessageId: { type: String, required: true },
    attempts: { type: Number, required: true },
    since: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { collection: EMAIL_INTAKE_FAILURES_COLLECTION, versionKey: false, timestamps: false },
);
EmailIntakeFailureSchema.index({ tenantId: 1, mailboxId: 1, providerMessageId: 1 }, { unique: true });
// MongoDB forgets the failures of a message a week after the last one (a TTL index is single-field).
EmailIntakeFailureSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** `IntakeFailureStore` behind the tenant chokepoint: one atomic increment per failure, outside the intake's own unit of work (it failed). */
export class MongoIntakeFailureStore implements IntakeFailureStore {
  constructor(private readonly failures: TenantScopedCollection<EmailIntakeFailureDoc>) {}

  /**
   * Two concurrent first failures race on the upsert: the filter is the unique index (tenant, mailbox, message) by equality, so MongoDB (4.2+) retries the
   * loser as an update and both are counted (pinned by a test).
   */
  async recordFailure(mailboxId: string, providerMessageId: string, now: Date): Promise<{ readonly attempts: number; readonly since: Date }> {
    const doc = await this.failures.findOneAndUpdate(
      { mailboxId, providerMessageId },
      // `$min`, not `$setOnInsert`: a record written without `since` gets it on its next failure, so its attempts can still span the window.
      { $inc: { attempts: 1 }, $set: { expiresAt: new Date(now.getTime() + KEPT_MS) }, $min: { since: now } },
      { upsert: true, outsideTransaction: true },
    );
    return { attempts: doc?.attempts ?? 1, since: doc?.since ?? now };
  }
}
