import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { IdGenerator } from '../../../shared/kernel/id-generator.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CompanyTagAssignment, CompanyTagAssignmentCriteria, CompanyTagAssignments } from '../../application/ports/company-tag-assignments.js';
import type { CompanyTagAssignmentDoc } from './company-tag-assignment.schema.js';

const canonicalAll = (ids: readonly string[]): string[] => ids.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined);

/**
 * ADR-0091 §3 over the `company_tags` collection of the tenant: one row per (product, company) that has tags, unique by index, upserted (or deleted, for an empty set) in the
 * ambient transaction. The page goes through the driver collection (Mongoose cannot compare a BSON UUID with `$lt`) on the `productId + companyId` index, newest company first.
 */
export class MongoCompanyTagAssignments implements CompanyTagAssignments {
  constructor(
    private readonly rows: TenantScopedCollection<CompanyTagAssignmentDoc>,
    private readonly ids: IdGenerator,
  ) {}

  async tagsOf(productId: string, companyId: string): Promise<readonly string[]> {
    const [product, company] = [canonicalUuid(productId), canonicalUuid(companyId)];
    if (product === undefined || company === undefined) return [];
    const row = await this.rows.findOne({ productId: toBinary(product), companyId: toBinary(company) }, { projection: { tagIds: 1 } });
    return row === null ? [] : row.tagIds.map(fromBinary);
  }

  async assign(productId: string, companyId: string, tagIds: readonly string[]): Promise<void> {
    const [product, company] = [canonicalUuid(productId), canonicalUuid(companyId)];
    if (product === undefined || company === undefined) return;
    const key = { productId: toBinary(product), companyId: toBinary(company) };
    const tags = canonicalAll(tagIds);
    if (tags.length === 0) {
      await this.rows.deleteOne(key);
      return;
    }
    await this.rows.updateOne(key, { $set: { tagIds: tags.map(toBinary) }, $setOnInsert: { _id: toBinary(this.ids.next()) } }, { upsert: true });
  }

  async page(productId: string, criteria: CompanyTagAssignmentCriteria): Promise<readonly CompanyTagAssignment[]> {
    const product = canonicalUuid(productId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if (product === undefined || (criteria.after !== undefined && after === undefined)) return [];
    const rows = await this.rows.driver.find(
      { productId: toBinary(product), ...(after === undefined ? {} : { companyId: { $lt: toBinary(after) } }) },
      { sort: { companyId: -1 }, limit: criteria.limit, projection: { companyId: 1, tagIds: 1 } },
    );
    return rows.map((row) => ({ companyId: fromBinary(row.companyId), tagIds: row.tagIds.map(fromBinary) }));
  }

  async ofCompany(companyId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
    const company = canonicalUuid(companyId);
    const products = canonicalAll(productIds);
    if (company === undefined || products.length === 0) return new Map();
    const rows = await this.rows.find({ companyId: toBinary(company), productId: { $in: products.map(toBinary) } }, { projection: { productId: 1, tagIds: 1 } });
    return new Map(rows.map((row) => [fromBinary(row.productId), row.tagIds.map(fromBinary)]));
  }
}
