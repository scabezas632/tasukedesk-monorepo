import { createHash } from 'node:crypto';
import type { Model } from 'mongoose';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { UsedToken, UsedTokenStore } from '../../application/ports/used-token.store.js';
import type { UsedTokenDoc } from './used-token.schema.js';

/** The key of a used token in the whole installation (ADR-0046 §6, F27, F33): the thumbprint of its verifying key, its issuer and its jti, as JSON so that no triple can be read as another. */
const idOf = ({ verifyingKey, issuer, jti }: UsedToken): string => createHash('sha256').update(JSON.stringify([verifyingKey, issuer, jti])).digest('hex');

/** `UsedTokenStore` over Mongo: an insert that the unique `_id` refuses is the answer "already used". Shared by every replica and every tenant, so a replay anywhere loses. */
export class MongoUsedTokenStore implements UsedTokenStore {
  constructor(private readonly model: Model<UsedTokenDoc>) {}

  async claim(token: UsedToken, expiresAt: Date): Promise<boolean> {
    const _id = idOf(token);
    try {
      await this.model.create([{ _id, issuer: token.issuer, expiresAt }]);
      return true;
    } catch (error) {
      if (isDuplicateKeyOn(error, '_id')) return false;
      throw error; // anything else is a store that cannot answer: the token is not accepted on a guess
    }
  }

  async release(token: UsedToken): Promise<void> {
    await this.model.deleteOne({ _id: idOf(token) });
  }
}
