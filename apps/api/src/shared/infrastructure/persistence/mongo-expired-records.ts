import type { TenantScopedCollection } from './tenant-scoped-collection.js';
import type { Binary } from './uuid-binary.js';

/** Deletes the documents of the tenant in context that are older than a date (ADR-0191 §6). Their ids are read first, because MongoDB deletes one or all, never a batch. */
export class MongoExpiredRecords<TDoc extends { _id: Binary }> {
  constructor(
    private readonly records: TenantScopedCollection<TDoc>,
    private readonly olderThan: (before: Date) => Record<string, unknown>,
    private readonly sort: Record<string, 1>,
  ) {}

  async deleteBefore(before: Date, limit: number): Promise<number> {
    const over = await this.records.driver.find(this.olderThan(before), { projection: { _id: 1 }, sort: this.sort, limit });
    if (over.length === 0) return 0;
    const { deletedCount } = await this.records.deleteMany({ _id: { $in: over.map(({ _id }) => _id) } });
    return deletedCount;
  }
}
