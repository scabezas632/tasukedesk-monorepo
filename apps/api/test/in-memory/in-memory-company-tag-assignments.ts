import type { CompanyTagAssignment, CompanyTagAssignmentCriteria, CompanyTagAssignments } from '../../src/products/application/ports/company-tag-assignments.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

interface Row {
  readonly productId: string;
  readonly companyId: string;
  readonly tagIds: readonly string[];
}

const canonicalAll = (ids: readonly string[]): string[] => ids.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined);

/** Same contract as the Mongo store (ADR-0091 §3): one row per (product, company) with tags, in the tenant of the context. */
export class InMemoryCompanyTagAssignments implements CompanyTagAssignments {
  private readonly rows = new TenantRows<Row>();

  tagsOf(productId: string, companyId: string): Promise<readonly string[]> {
    return Promise.resolve([...(this.rows.get(keyOf(productId, companyId))?.tagIds ?? [])]);
  }

  assign(productId: string, companyId: string, tagIds: readonly string[]): Promise<void> {
    const [product, company] = [canonicalUuid(productId), canonicalUuid(companyId)];
    if (product === undefined || company === undefined) return Promise.resolve();
    const tags = canonicalAll(tagIds);
    if (tags.length === 0) this.rows.delete(keyOf(product, company));
    else this.rows.set(keyOf(product, company), { productId: product, companyId: company, tagIds: tags });
    return Promise.resolve();
  }

  page(productId: string, criteria: CompanyTagAssignmentCriteria): Promise<readonly CompanyTagAssignment[]> {
    const product = canonicalUuid(productId);
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if (product === undefined || (criteria.after !== undefined && after === undefined)) return Promise.resolve([]);
    const rows = this.rows
      .values()
      .filter((row) => row.productId === product && (after === undefined || row.companyId < after))
      .sort((a, b) => (a.companyId < b.companyId ? 1 : -1))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(({ companyId, tagIds }) => ({ companyId, tagIds: [...tagIds] })));
  }

  ofCompany(companyId: string, productIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
    const company = canonicalUuid(companyId);
    const products = canonicalAll(productIds);
    return Promise.resolve(new Map(this.rows.values().filter((row) => row.companyId === company && products.includes(row.productId)).map((row) => [row.productId, [...row.tagIds]])));
  }

  clear(): void {
    this.rows.clear();
  }
}

const keyOf = (productId: string, companyId: string): string => `${canonicalUuid(productId) ?? productId}:${canonicalUuid(companyId) ?? companyId}`;
