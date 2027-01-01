import type { AffectedCustomer, AffectedCustomersPage, BulletinCustomers, CustomerFacts } from '../../src/bulletins/application/ports/bulletin-customers.js';
import { TenantRows } from './tenant-rows.js';

export interface KnownCustomer {
  readonly id: string;
  readonly displayName: string;
  readonly companyId: string | null;
  /** The products that know them. */
  readonly knownIn: readonly string[];
  readonly frozenAt?: Date;
}

/** Same contract as the contacts context: what each one said is kept with them, and goes with them. */
export class InMemoryBulletinCustomers implements BulletinCustomers {
  private readonly rows = new TenantRows<KnownCustomer & { readonly said: ReadonlyMap<string, Date> }>();
  /** Whose facts were asked, in turn. */
  readonly asked: string[] = [];

  constructor(customers: readonly KnownCustomer[] = []) {
    for (const customer of customers) this.put(customer);
  }

  /** Adds somebody, or changes them without losing what they said. */
  put(customer: KnownCustomer): void {
    this.rows.set(customer.id, { ...customer, said: this.rows.get(customer.id)?.said ?? new Map<string, Date>() });
  }

  remove(contactId: string): void {
    this.rows.delete(contactId);
  }

  factsOf(contactId: string): Promise<CustomerFacts> {
    this.asked.push(contactId);
    const found = this.rows.get(contactId);
    return Promise.resolve({ companyId: found?.companyId ?? null, affectedBy: new Set(found?.said.keys()) });
  }

  markAffected({ contactId, bulletinId, at }: { readonly contactId: string; readonly bulletinId: string; readonly at: Date }): Promise<void> {
    const found = this.rows.get(contactId);
    if (found !== undefined && !found.said.has(bulletinId)) this.rows.set(contactId, { ...found, said: new Map([...found.said, [bulletinId, at]]) });
    return Promise.resolve();
  }

  saidBy(contactIds: readonly string[]): Promise<ReadonlyArray<{ readonly bulletinId: string; readonly at: Date }>> {
    const said = contactIds.flatMap((id) => [...(this.rows.get(id)?.said ?? [])].map(([bulletinId, at]) => ({ bulletinId, at })));
    return Promise.resolve(said.sort((a, b) => a.at.getTime() - b.at.getTime()));
  }

  affectedCounts(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const counted = bulletinIds.map((id) => [id, this.rows.values().filter(({ said }) => said.has(id)).length] as const);
    return Promise.resolve(new Map(counted.filter(([, count]) => count > 0)));
  }

  affectedOf(bulletinId: string, { productIds, limit, after }: AffectedCustomersPage): Promise<{ readonly total: number; readonly customers: readonly AffectedCustomer[] }> {
    const known = this.rows.values().flatMap(({ id, displayName, companyId, knownIn, said, frozenAt }) => {
      const at = said.get(bulletinId);
      return at !== undefined && knownIn.some((productId) => productIds.includes(productId)) ? [{ id, displayName, companyId, at, ...(frozenAt === undefined ? {} : { frozenAt }) }] : [];
    });
    const isBefore = (a: Pick<AffectedCustomer, 'at' | 'id'>, b: Pick<AffectedCustomer, 'at' | 'id'>): boolean => a.at < b.at || (a.at.getTime() === b.at.getTime() && a.id < b.id);
    const customers = known.sort((a, b) => (isBefore(a, b) ? 1 : -1)).filter((customer) => after === undefined || isBefore(customer, after));
    return Promise.resolve({ total: known.length, customers: customers.slice(0, limit) });
  }

  forgetAffected(bulletinId: string): Promise<void> {
    for (const row of this.rows.values()) this.rows.set(row.id, { ...row, said: new Map([...row.said].filter(([id]) => id !== bulletinId)) });
    return Promise.resolve();
  }
}
