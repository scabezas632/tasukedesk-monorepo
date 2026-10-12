import type { Model } from 'mongoose';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { SetupCodeEntry, SetupCodeStore } from '../../application/ports/setup-codes.js';
import type { SetupCodeDoc } from './setup-code.schema.js';

/**
 * `SetupCodeStore` over the directory database (ADR-0052 §4). Burning is one `findOneAndDelete` on the digest, the organization and the expiry (of two claims with one code,
 * one wins), then every other code of the organization goes. Model operations join the unit of work they run in, so a claim that rolls back keeps its code.
 */
export class MongoSetupCodeStore implements SetupCodeStore {
  constructor(private readonly model: Model<SetupCodeDoc>) {}

  async add(entry: SetupCodeEntry): Promise<void> {
    await this.model.create([{ _id: entry.hash, tenantId: toBinary(entry.tenantId), createdAt: entry.createdAt, expiresAt: entry.expiresAt }]);
  }

  async isValid(hash: string, tenantId: TenantId, now: Date): Promise<boolean> {
    return (await this.model.exists({ _id: hash, tenantId: toBinary(tenantId), expiresAt: { $gt: now } })) !== null;
  }

  async consume(hash: string, tenantId: TenantId, now: Date): Promise<boolean> {
    const burned = await this.model.findOneAndDelete({ _id: hash, tenantId: toBinary(tenantId), expiresAt: { $gt: now } }).lean().exec();
    if (burned === null) return false;
    await this.clear(tenantId);
    return true;
  }

  async clear(tenantId: TenantId): Promise<void> {
    await this.model.deleteMany({ tenantId: toBinary(tenantId) }).exec();
  }
}
