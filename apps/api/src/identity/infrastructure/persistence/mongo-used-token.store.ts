import { createHash } from 'node:crypto';
import type { Model } from 'mongoose';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { UsedTokenStore } from '../../application/ports/used-token.store.js';
import type { UsedTokenDoc } from './used-token.schema.js';

/** The key of a used token in the whole installation (ADR-0046 §6): its issuer and its jti, as JSON so that no issuer and jti can be read as another pair. */
const idOf = (issuer: string, jti: string): string => createHash('sha256').update(JSON.stringify([issuer, jti])).digest('hex');

/** `UsedTokenStore` over Mongo: an insert that the unique `_id` refuses is the answer "already used". Shared by every replica and every tenant, so a replay anywhere loses. */
export class MongoUsedTokenStore implements UsedTokenStore {
  constructor(private readonly model: Model<UsedTokenDoc>) {}

  async claim(issuer: string, jti: string, expiresAt: Date): Promise<boolean> {
    const _id = idOf(issuer, jti);
    try {
      await this.model.create([{ _id, issuer, expiresAt }]);
      return true;
    } catch (error) {
      if (isDuplicateKeyOn(error, '_id')) return false;
      throw error; // anything else is a store that cannot answer: the token is not accepted on a guess
    }
  }

  async release(issuer: string, jti: string): Promise<void> {
    await this.model.deleteOne({ _id: idOf(issuer, jti) });
  }
}
