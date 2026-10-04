import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type {
  CompanyAdministrationNotAllowedError,
  CompanyDomainTakenError,
  CompanyNameTakenError,
  CompanyNotFoundError,
  FreeEmailDomainNotAllowedError,
  InvalidCompanyDataError,
} from '../domain/company.errors.js';
import type { CompanyRepository } from '../domain/company.repository.js';
import type { FreeEmailProviders } from '../domain/free-email-providers.js';
import type { CompanyAdministrationPolicy } from './company-administration.policy.js';
import { loadCompany } from './load-company.js';

export interface AddCompanyDomainCommand {
  readonly actor: ActorRef;
  readonly companyId: string;
  readonly domain: string;
  readonly correlationId?: string;
}

export type AddCompanyDomainError =
  | CompanyAdministrationNotAllowedError | CompanyNotFoundError | InvalidCompanyDataError | FreeEmailDomainNotAllowedError | CompanyDomainTakenError | CompanyNameTakenError | ConcurrencyError;

/**
 * ADR-0032: a platform admin gives a company an e-mail domain, which is how an address finds its company (docs/03, step
 * 3). A free mailbox provider is refused; a domain belongs to one company, decided by the unique index under a race.
 * Adding a domain the company already has is a no-op: nothing is saved nor recorded.
 */
export class AddCompanyDomain {
  constructor(
    private readonly companies: CompanyRepository,
    private readonly freeProviders: FreeEmailProviders,
    private readonly policy: CompanyAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AddCompanyDomainCommand): Promise<Result<void, AddCompanyDomainError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, AddCompanyDomainError>> => {
      const loaded = await loadCompany(this.companies, command.companyId);
      if (loaded.isErr()) return loaded;
      const company = loaded.unwrap();
      const added = company.addDomain(command.domain, this.freeProviders, ctx);
      if (added.isErr()) return added;
      if (company.peekEvents().length === 0) return Ok(undefined);
      return this.companies.save(company);
    });
  }
}
