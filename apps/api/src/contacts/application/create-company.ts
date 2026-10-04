import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { Company } from '../domain/company.js';
import type { CompanyAdministrationNotAllowedError, CompanyDomainTakenError, CompanyNameTakenError, InvalidCompanyDataError } from '../domain/company.errors.js';
import type { CompanyRepository } from '../domain/company.repository.js';
import type { CompanyAdministrationPolicy } from './company-administration.policy.js';

export interface CreateCompanyCommand {
  readonly actor: ActorRef;
  readonly name: string;
  readonly correlationId?: string;
}

export type CreateCompanyError = CompanyAdministrationNotAllowedError | InvalidCompanyDataError | CompanyNameTakenError | CompanyDomainTakenError | ConcurrencyError; // the repository can name either index

/** ADR-0032: a platform admin adds a company to the registry. Two companies never share a name: the fast path is the repository's answer, and its unique index decides under a race. */
export class CreateCompany {
  constructor(
    private readonly companies: CompanyRepository,
    private readonly policy: CompanyAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: CreateCompanyCommand): Promise<Result<{ companyId: string }, CreateCompanyError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // The driver re-runs the callback after a transient error: the aggregate (id, state, pending events) is built per attempt.
    return this.unitOfWork.run(async (): Promise<Result<{ companyId: string }, CreateCompanyError>> => {
      const created = Company.create({ name: command.name }, ctx);
      if (created.isErr()) return created;
      const company = created.unwrap();
      const saved = await this.companies.save(company);
      if (saved.isErr()) return saved;
      return Ok({ companyId: company.id });
    });
  }
}
