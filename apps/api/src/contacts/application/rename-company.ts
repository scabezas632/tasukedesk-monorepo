import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { CompanyAdministrationNotAllowedError, CompanyDomainTakenError, CompanyNameTakenError, CompanyNotFoundError, InvalidCompanyDataError } from '../domain/company.errors.js';
import type { CompanyRepository } from '../domain/company.repository.js';
import type { CompanyAdministrationPolicy } from './company-administration.policy.js';
import { loadCompany } from './load-company.js';

export interface RenameCompanyCommand {
  readonly actor: ActorRef;
  readonly companyId: string;
  readonly name: string;
  readonly correlationId?: string;
}

export type RenameCompanyError = CompanyAdministrationNotAllowedError | CompanyNotFoundError | InvalidCompanyDataError | CompanyNameTakenError | CompanyDomainTakenError | ConcurrencyError; // the repository can name either index

/**
 * ADR-0032 (updated): a platform admin renames a company, with the rules of the creation. Two companies never share a name: the unique index decides under a race. The same name writes
 * nothing, and the contacts linked to the company stay linked (the link is the company's id). The policy answers before anything is read, so a stranger learns nothing about which
 * companies exist. The event and the audit entry name the company, never its name.
 */
export class RenameCompany {
  constructor(
    private readonly companies: CompanyRepository,
    private readonly policy: CompanyAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RenameCompanyCommand): Promise<Result<void, RenameCompanyError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, RenameCompanyError>> => {
      const loaded = await loadCompany(this.companies, command.companyId);
      if (loaded.isErr()) return loaded;
      const company = loaded.unwrap();
      const renamed = company.rename(command.name, ctx);
      if (renamed.isErr()) return renamed;
      if (company.peekEvents().length === 0) return Ok(undefined);
      return this.companies.save(company);
    });
  }
}
