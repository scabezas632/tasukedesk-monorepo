import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { Company, companyNameKey } from '../../domain/company.js';
import { CompanyDomainTakenError, CompanyNameTakenError } from '../../domain/company.errors.js';
import type { CompanyRepository } from '../../domain/company.repository.js';
import { COMPANY_DOMAIN_INDEX_KEY, COMPANY_NAME_INDEX_KEY } from './company.schema.js';
import type { CompanyDoc } from './company.schema.js';

const toAggregate = (doc: CompanyDoc): Company => Company.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, name: doc.name, domains: [...doc.domains] });

export class MongoCompanyRepository implements CompanyRepository {
  constructor(
    private readonly companies: TenantScopedCollection<CompanyDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Company>> {
    const doc = await this.companies.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByDomain(domain: string): Promise<Option<Company>> {
    // The extra predicate is the partial index's own filter: without it the planner may not use the index and would scan. The tenant, its first key, is the chokepoint's.
    const doc = await this.companies.findOne({ domains: domain, 'domains.0': { $exists: true } });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByName(name: string): Promise<Option<Company>> {
    const doc = await this.companies.findOne({ nameKey: companyNameKey(name) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async save(company: Company): Promise<Result<void, ConcurrencyError | CompanyNameTakenError | CompanyDomainTakenError>> {
    const s = company.toSnapshot();
    const document = { _id: toBinary(s.id), name: s.name, nameKey: companyNameKey(s.name), domains: s.domains };
    try {
      return await this.writer.saveAggregate(this.companies, company, { aggregateType: 'Company', document });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the name and domain indexes mean.
      if (isDuplicateKeyOn(error, ...(Object.keys(COMPANY_NAME_INDEX_KEY) as [string, string]))) return Err(new CompanyNameTakenError());
      if (isDuplicateKeyOn(error, ...(Object.keys(COMPANY_DOMAIN_INDEX_KEY) as [string, string]))) return Err(new CompanyDomainTakenError());
      throw error;
    }
  }
}
