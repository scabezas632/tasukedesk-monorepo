import { createHash } from 'node:crypto';
import type { Model } from 'mongoose';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { UsedTokenStore } from '../../application/ports/used-token.store.js';
import type { UsedTokenDoc } from './used-token.schema.js';

/** `UsedTokenStore` over Mongo: an insert that the unique `_id` refuses is the answer "already used". Shared by every replica, so a replay on another one loses too. */
export class MongoUsedTokenStore implements UsedTokenStore {
  constructor(private readonly model: Model<UsedTokenDoc>) {}

  async claim(provider: string, jti: string, expiresAt: Date): Promise<boolean> {
    const _id = createHash('sha256').update(JSON.stringify([provider, jti])).digest('hex');
    try {
      await this.model.create([{ _id, provider, expiresAt }]);
      return true;
    } catch (error) {
      if (isDuplicateKeyOn(error, '_id')) return false;
      throw error; // anything else is a store that cannot answer: the token is not accepted on a guess
    }
  }
}
