import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { testTenants } from '../support/tenant.js';

/**
 * The rows of an in-memory store, each owned by the tenant it was written in (ADR-0030): what the TenantScopedCollection does for the Mongo stores.
 * Every read and write sees only the rows of the tenant of the test context (`testTenants`).
 */
export class TenantRows<T> {
  private readonly rows = new Map<string, { readonly tenantId: TenantId; readonly row: T }>();

  get(id: string): T | undefined {
    const entry = this.rows.get(id);
    return entry === undefined || entry.tenantId !== testTenants.current() ? undefined : entry.row;
  }

  /** Writes a row of the current tenant. An id another tenant holds is a bug of the test (Mongo answers a duplicate `_id`). */
  set(id: string, row: T): void {
    const tenantId = testTenants.current();
    const entry = this.rows.get(id);
    if (entry !== undefined && entry.tenantId !== tenantId) throw new Error(`Row ${id} belongs to another tenant`);
    this.rows.set(id, { tenantId, row });
  }

  /** Removes a row of the current tenant; a row of another tenant stays. */
  delete(id: string): void {
    if (this.rows.get(id)?.tenantId === testTenants.current()) this.rows.delete(id);
  }

  values(): T[] {
    const tenantId = testTenants.current();
    return [...this.rows.values()].filter((entry) => entry.tenantId === tenantId).map((entry) => entry.row);
  }

  /** The rows of every tenant: only for what is asked across tenants on purpose (a globally unique issuer, the preflight of a browser). */
  inAnyTenant(): T[] {
    return [...this.rows.values()].map((entry) => entry.row);
  }

  clear(): void {
    this.rows.clear();
  }
}
