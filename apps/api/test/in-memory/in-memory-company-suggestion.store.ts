import type { CompanySuggestionCriteria, CompanySuggestionRow, CompanySuggestionStore } from '../../src/contacts/application/ports/company-suggestion.store.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { testTenants } from '../support/tenant.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as `MongoCompanySuggestionStore`: one row per domain of the tenant of the context. */
export class InMemoryCompanySuggestionStore implements CompanySuggestionStore {
  /** Keyed by the tenant and the domain: a domain is unique in a tenant, and two tenants may both have it. */
  private readonly rows = new TenantRows<CompanySuggestionRow>();

  record(domain: string, contactCount: number, newId: string): Promise<void> {
    const row = this.rows.get(this.keyOf(domain));
    if (contactCount > 0) this.rows.set(this.keyOf(domain), { id: row?.id ?? newId, domain, contactCount, dismissed: row?.dismissed ?? false });
    else if (row?.dismissed === true) this.rows.set(this.keyOf(domain), { ...row, contactCount: 0 });
    else this.rows.delete(this.keyOf(domain));
    return Promise.resolve();
  }

  find(domain: string): Promise<Option<CompanySuggestionRow>> {
    const row = this.rows.get(this.keyOf(domain));
    return Promise.resolve(row === undefined ? None : Some({ ...row }));
  }

  page(criteria: CompanySuggestionCriteria): Promise<readonly CompanySuggestionRow[]> {
    const after = criteria.after;
    const rows = this.rows
      .values()
      .filter((row) => row.contactCount > 0 && (criteria.includeDismissed || !row.dismissed))
      .sort((a, b) => b.contactCount - a.contactCount || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .filter((row) => after === undefined || row.contactCount < after.contactCount || (row.contactCount === after.contactCount && row.id > after.id));
    return Promise.resolve(rows.slice(0, criteria.limit).map((row) => ({ ...row })));
  }

  markDismissed(domain: string, dismissed: boolean): Promise<boolean> {
    const row = this.rows.get(this.keyOf(domain));
    if (row === undefined || row.dismissed === dismissed) return Promise.resolve(false);
    this.rows.set(this.keyOf(domain), { ...row, dismissed });
    return Promise.resolve(true);
  }

  /** Every row of the tenant of the context, as stored. */
  all(): CompanySuggestionRow[] {
    return this.rows.values().map((row) => ({ ...row }));
  }

  private keyOf(domain: string): string {
    return `${testTenants.current()}:${domain}`;
  }
}
