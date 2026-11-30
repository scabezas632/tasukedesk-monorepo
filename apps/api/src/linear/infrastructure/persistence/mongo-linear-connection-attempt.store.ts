import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { LinearConnectionAttempt, LinearConnectionAttemptStore } from '../../application/ports/linear-connection-attempts.js';

export const LINEAR_CONNECTION_ATTEMPTS_COLLECTION = 'linear_connection_attempts';

/** A Linear connection in progress, keyed by the digest of its state (never the state itself); the verifier sealed. A new collection. */
export interface LinearConnectionAttemptDoc {
  _id: string;
  tenantId: Binary;
  agentId: Binary;
  codeVerifier: string;
  createdAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
}

export const LinearConnectionAttemptSchema = new Schema<LinearConnectionAttemptDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    codeVerifier: { type: String, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
  },
  { collection: LINEAR_CONNECTION_ATTEMPTS_COLLECTION, versionKey: false, timestamps: false },
);
// MongoDB removes an attempt once it expired; until then a consumed one is marked, so a second return finds nothing.
LinearConnectionAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/**
 * `LinearConnectionAttemptStore` behind the tenant chokepoint: the browser's return comes with the agent's session, so its organization is known. The same
 * shape as the mailbox attempts (`MongoConnectionAttemptStore`) without a mailbox: an organization has one connection, so the attempt names nothing else.
 */
export class MongoLinearConnectionAttemptStore implements LinearConnectionAttemptStore {
  constructor(private readonly attempts: TenantScopedCollection<LinearConnectionAttemptDoc>) {}

  async save(attempt: LinearConnectionAttempt): Promise<void> {
    await this.attempts.create([{ _id: attempt.stateHash, agentId: toBinary(attempt.agentId), codeVerifier: attempt.codeVerifier, createdAt: attempt.createdAt, expiresAt: attempt.expiresAt, consumedAt: null }]);
  }

  /** One conditional update: of two returns with one state exactly one finds it unconsumed. */
  async consume(stateHash: string, agentId: string, now: Date): Promise<Option<LinearConnectionAttempt>> {
    const doc = await this.attempts.findOneAndUpdate({ _id: stateHash, agentId: toBinary(agentId), consumedAt: null, expiresAt: { $gt: now } }, { $set: { consumedAt: now } });
    if (doc === null) return None;
    return Some({ stateHash: doc._id, agentId: fromBinary(doc.agentId), codeVerifier: doc.codeVerifier as SealedSecret, createdAt: doc.createdAt, expiresAt: doc.expiresAt });
  }
}
