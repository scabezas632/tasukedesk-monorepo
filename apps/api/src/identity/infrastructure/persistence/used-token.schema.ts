import { Schema } from 'mongoose';

export const USED_TOKENS_COLLECTION = 'agent_used_tokens';

/**
 * A token of an agent identity provider that was accepted. `_id` is a digest of the (verifying key thumbprint, issuer, jti) triple, in the whole installation (ADR-0046 §6, F33): the unique `_id` index is what
 * makes a concurrent replay lose, in any tenant, and the jti itself (an identifier the provider chose, possibly guessable) is not stored. `expiresAt` is when no token with that
 * jti can verify any more; the TTL index drops the row then.
 */
export interface UsedTokenDoc {
  _id: string;
  /** The issuer of the token: configuration, never anything of a person. */
  issuer: string;
  expiresAt: Date;
}

export const UsedTokenSchema = new Schema<UsedTokenDoc>(
  {
    _id: { type: String, required: true },
    issuer: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: USED_TOKENS_COLLECTION, versionKey: false, timestamps: false },
);

UsedTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
