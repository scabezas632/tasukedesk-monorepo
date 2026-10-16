import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { IdGenerator } from '../../../shared/kernel/id-generator.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CompanySlaAssignment, CompanySlaAssignmentCriteria, CompanySlaAssignments } from '../../application/ports/company-sla-assignments.js';
import type { CompanySlaAssignmentDoc } from './company-sla-assignment.schema.js';

const canonicalAll = (ids: readonly string[]): string[] => ids.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined);

/**
 * ADR-0060 §3 over the `company_sla_policies` collection of the tenant: one row per (product, company), unique by index, upserted in the ambient transaction. The page goes
 * through the driver collection (Mongoose cannot compare a BSON UUID with `$lt`) on the `productId + companyId` index, newest company first.
 */
export class MongoCompanySlaAssignments implements CompanySlaAssignments {
  constructor(
    private readonly rows: TenantScopedCollection<CompanySlaAssignmentDoc>,
    private readonly ids: IdGenerator,
  ) {}

  async policyOf(productId: string, companyId: string): Promise<Option<string>> {
    const [product, company] = [canonicalUuid(productId), canonicalUuid(companyId)];
    if (product === undefined || company === undefined) return None;
    const row = await this.rows.findOne({ productId: toBinary(product), companyId: toBinary(company) }, { projection: { policyId: 1 } });
    return row === null ? None : Some(fromBinary(row.policyId));
  }

  async assign(productId: string, companyId: string, policyId: string | null): Promise<void> {
    const [product, company] = [canonicalUuid(productId), canonicalUuid(companyId)];
    if (product === undefined || company === undefined) return;
    const key = { productId: toBinary(product), companyId: toBinary(company) };
    if (policyId === null) {
      await this.rows.deleteOne(key);
      return;
    }
    const policy = canonicalUuid(policyId);
    if (policy === undefined) return;
    await this.rows.updateOne(key, { $set: { policyId: toBinary(policy) }, $setOnInsert: { _id: toBinary(this.ids.next()) } }, { upsert: true });
  }

  async page(productId: string, criteria: CompanySlaAssignmentCriteria): Promise<readonly CompanySlaAssignment[]> {
    const product = canonicalUuid(productId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if (product === undefined || (criteria.after !== undefined && after === undefined)) return [];
    const rows = await this.rows.driver.find(
      { productId: toBinary(product), policyId: { $in: canonicalAll(criteria.policyIds).map(toBinary) }, ...(after === undefined ? {} : { companyId: { $lt: toBinary(after) } }) },
      { sort: { companyId: -1 }, limit: criteria.limit, projection: { companyId: 1, policyId: 1 } },
    );
    return rows.map((row) => ({ companyId: fromBinary(row.companyId), policyId: fromBinary(row.policyId) }));
  }

  async ofCompany(companyId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const company = canonicalUuid(companyId);
    const products = canonicalAll(productIds);
    if (company === undefined || products.length === 0) return new Map();
    const rows = await this.rows.find({ companyId: toBinary(company), productId: { $in: products.map(toBinary) } }, { projection: { productId: 1, policyId: 1 } });
    return new Map(rows.map((row) => [fromBinary(row.productId), fromBinary(row.policyId)]));
  }
}
