import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { MailboxConnectionAttempt, MailboxConnectionAttemptStore } from '../../application/ports/mailbox-connection.js';

export const MAILBOX_CONNECTION_ATTEMPTS_COLLECTION = 'mailbox_connection_attempts';

/** A connection of a mailbox in progress, keyed by the digest of its state (never the state itself); the verifier sealed. */
export interface MailboxConnectionAttemptDoc {
  _id: string;
  tenantId: Binary;
  mailboxId: Binary;
  agentId: Binary;
  codeVerifier: string;
  createdAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
}

export const MailboxConnectionAttemptSchema = new Schema<MailboxConnectionAttemptDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    mailboxId: { type: Schema.Types.UUID, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    codeVerifier: { type: String, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
  },
  { collection: MAILBOX_CONNECTION_ATTEMPTS_COLLECTION, versionKey: false, timestamps: false },
);
// MongoDB removes an attempt once it expired (a TTL index is single-field); until then a consumed one is marked, so a second return finds nothing.
MailboxConnectionAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** `MailboxConnectionAttemptStore` behind the tenant chokepoint: the return of the browser comes with the agent's session, so its organization is known. */
export class MongoConnectionAttemptStore implements MailboxConnectionAttemptStore {
  constructor(private readonly attempts: TenantScopedCollection<MailboxConnectionAttemptDoc>) {}

  async save(attempt: MailboxConnectionAttempt): Promise<void> {
    await this.attempts.create([
      { _id: attempt.stateHash, mailboxId: toBinary(attempt.mailboxId), agentId: toBinary(attempt.agentId), codeVerifier: attempt.codeVerifier, createdAt: attempt.createdAt, expiresAt: attempt.expiresAt, consumedAt: null },
    ]);
  }

  /** One conditional update: of two returns with one state exactly one finds it unconsumed. */
  async consume(stateHash: string, agentId: string, now: Date): Promise<Option<MailboxConnectionAttempt>> {
    const doc = await this.attempts.findOneAndUpdate({ _id: stateHash, agentId: toBinary(agentId), consumedAt: null, expiresAt: { $gt: now } }, { $set: { consumedAt: now } });
    if (doc === null) return None;
    return Some({ stateHash: doc._id, mailboxId: fromBinary(doc.mailboxId), agentId: fromBinary(doc.agentId), codeVerifier: doc.codeVerifier as SealedSecret, createdAt: doc.createdAt, expiresAt: doc.expiresAt });
  }
}
