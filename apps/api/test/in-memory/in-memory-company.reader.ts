import type { CompanyListCriteria, CompanyReader, CompanyRow } from '../../src/contacts/application/ports/company.reader.js';
import { companyNameKey } from '../../src/contacts/domain/company.js';
import type { CompanySnapshot } from '../../src/contacts/domain/company.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

const rowOf = (s: CompanySnapshot): CompanyRow => ({ id: s.id, name: s.name, domains: [...s.domains] });

/** Same contract as the Mongo reader, over the rows of an in-memory repository. */
export class InMemoryCompanyReader implements CompanyReader {
  constructor(private readonly source: { snapshots(): CompanySnapshot[] }) {}

  page(criteria: CompanyListCriteria): Promise<readonly CompanyRow[]> {
    const after = criteria.after === undefined ? undefined : canonicalUuid(criteria.after);
    if (criteria.after !== undefined && after === undefined) return Promise.resolve([]);
    const rows = this.source
      .snapshots()
      .filter((s) => after === undefined || s.id < after)
      .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(rowOf));
  }

  findById(id: string): Promise<Option<CompanyRow>> {
    const canonical = canonicalUuid(id);
    const found = canonical === undefined ? undefined : this.source.snapshots().find((s) => s.id === canonical);
    return Promise.resolve(found === undefined ? None : Some(rowOf(found)));
  }

  idsByNamePrefix(text: string, limit: number): Promise<readonly string[]> {
    const key = companyNameKey(text);
    if (key === '') return Promise.resolve([]);
    const ids = this.source
      .snapshots()
      .filter((s) => companyNameKey(s.name).startsWith(key))
      .map((s) => s.id)
      .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
      .slice(0, limit);
    return Promise.resolve(ids);
  }

  namesOf(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const asked = new Set(ids.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined));
    return Promise.resolve(new Map(this.source.snapshots().filter((s) => asked.has(s.id)).map((s) => [s.id, s.name])));
  }
}
