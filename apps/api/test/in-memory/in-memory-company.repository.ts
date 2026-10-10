import { Company, companyNameKey } from '../../src/contacts/domain/company.js';
import type { CompanySnapshot } from '../../src/contacts/domain/company.js';
import { CompanyDomainTakenError, CompanyNameTakenError } from '../../src/contacts/domain/company.errors.js';
import type { CompanyRepository } from '../../src/contacts/domain/company.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository, including the name and the domains unique per tenant (ADR-0030 §6). */
export class InMemoryCompanyRepository implements CompanyRepository {
  private readonly rows = new TenantRows<CompanySnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Company>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Company.fromSnapshot(row)));
  }

  findByDomain(domain: string): Promise<Option<Company>> {
    const row = [...this.rows.values()].find((r) => r.domains.includes(domain));
    return Promise.resolve(row === undefined ? None : Some(Company.fromSnapshot(row)));
  }

  findByName(name: string): Promise<Option<Company>> {
    const key = companyNameKey(name);
    const row = [...this.rows.values()].find((r) => companyNameKey(r.name) === key);
    return Promise.resolve(row === undefined ? None : Some(Company.fromSnapshot(row)));
  }

  save(company: Company): Promise<Result<void, ConcurrencyError | CompanyNameTakenError | CompanyDomainTakenError>> {
    const snapshot = company.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Company', snapshot.id)));
    const others = [...this.rows.values()].filter((r) => r.id !== snapshot.id);
    if (others.some((r) => companyNameKey(r.name) === companyNameKey(snapshot.name))) return Promise.resolve(Err(new CompanyNameTakenError()));
    if (others.some((r) => r.domains.some((d) => snapshot.domains.includes(d)))) return Promise.resolve(Err(new CompanyDomainTakenError()));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...company.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** What is stored in the tenant of the context, as snapshots: the source of the in-memory reader. */
  snapshots(): CompanySnapshot[] {
    return [...this.rows.values()].map((row) => ({ ...row, domains: [...row.domains] }));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
