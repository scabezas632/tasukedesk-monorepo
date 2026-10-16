import type { CompanySlaAssignment, CompanySlaAssignmentCriteria, CompanySlaAssignments } from '../../src/products/application/ports/company-sla-assignments.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

interface Row {
  readonly productId: string;
  readonly companyId: string;
  readonly policyId: string;
}

/** Same contract as the Mongo store (ADR-0060 §3): one row per (product, company), in the tenant of the context. */
export class InMemoryCompanySlaAssignments implements CompanySlaAssignments {
  private readonly rows = new TenantRows<Row>();

  policyOf(productId: string, companyId: string): Promise<Option<string>> {
    const row = this.rows.get(keyOf(productId, companyId));
    return Promise.resolve(row === undefined ? None : Some(row.policyId));
  }

  assign(productId: string, companyId: string, policyId: string | null): Promise<void> {
    const [product, company] = [canonicalUuid(productId), canonicalUuid(companyId)];
    if (product === undefined || company === undefined) return Promise.resolve();
    if (policyId === null) this.rows.delete(keyOf(product, company));
    else this.rows.set(keyOf(product, company), { productId: product, companyId: company, policyId: canonicalUuid(policyId) ?? policyId });
    return Promise.resolve();
  }

  page(productId: string, criteria: CompanySlaAssignmentCriteria): Promise<readonly CompanySlaAssignment[]> {
    const product = canonicalUuid(productId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if (product === undefined || (criteria.after !== undefined && after === undefined)) return Promise.resolve([]);
    const rows = this.rows
      .values()
      .filter((row) => row.productId === product && criteria.policyIds.includes(row.policyId) && (after === undefined || row.companyId < after))
      .sort((a, b) => (a.companyId < b.companyId ? 1 : -1))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(({ companyId, policyId }) => ({ companyId, policyId })));
  }

  ofCompany(companyId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const company = canonicalUuid(companyId);
    const products = productIds.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined);
    return Promise.resolve(new Map(this.rows.values().filter((row) => row.companyId === company && products.includes(row.productId)).map((row) => [row.productId, row.policyId])));
  }

  clear(): void {
    this.rows.clear();
  }
}

const keyOf = (productId: string, companyId: string): string => `${canonicalUuid(productId) ?? productId}:${canonicalUuid(companyId) ?? companyId}`;
