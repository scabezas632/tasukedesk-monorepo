import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { CompanyAdministrationNotAllowedError, CompanyDomainTakenError, CompanyNameTakenError, CompanyNotFoundError, InvalidCompanyDataError } from '../domain/company.errors.js';
import type { CompanyRepository } from '../domain/company.repository.js';
import type { CompanyAdministrationPolicy } from './company-administration.policy.js';
import { loadCompany } from './load-company.js';

export interface RemoveCompanyDomainCommand {
  readonly actor: ActorRef;
  readonly companyId: string;
  readonly domain: string;
  readonly correlationId?: string;
}

export type RemoveCompanyDomainError = CompanyAdministrationNotAllowedError | CompanyNotFoundError | InvalidCompanyDataError | CompanyNameTakenError | CompanyDomainTakenError | ConcurrencyError; // the repository can name either index

/**
 * ADR-0032 (updated): a platform admin takes an e-mail domain out of a company. Idempotent, like adding one: a domain the company does not have answers success and writes nothing (a
 * second DELETE of the same domain, or two admins at once, is not an error: the loser of a race reads the company again, once, and finds the work done or does it on top of the rival's). The contacts already linked to the company stay linked: the domain never replaced a linked company, it only
 * found it for an address without one (docs/03 step 3). The policy answers before anything is read, so a stranger learns nothing about which companies exist. The event and the audit
 * entry name the company and the domain, which is not personal data.
 */
export class RemoveCompanyDomain {
  constructor(
    private readonly companies: CompanyRepository,
    private readonly policy: CompanyAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RemoveCompanyDomainCommand): Promise<Result<void, RemoveCompanyDomainError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const first = await this.attempt(command, ctx);
    // A stale version means somebody else changed the company between the read and the save. Removing is idempotent, so reading again is safe: the domain is gone already (nothing to do) or is
    // removed on top of the rival's change. Only a second loss is reported, for the caller to retry.
    if (first.isErr() && first.unwrapErr() instanceof ConcurrencyError) return this.attempt(command, ctx);
    return first;
  }

  private attempt(command: RemoveCompanyDomainCommand, ctx: DomainContext): Promise<Result<void, RemoveCompanyDomainError>> {
    return this.unitOfWork.run(async (): Promise<Result<void, RemoveCompanyDomainError>> => {
      const loaded = await loadCompany(this.companies, command.companyId);
      if (loaded.isErr()) return loaded;
      const company = loaded.unwrap();
      const removed = company.removeDomain(command.domain, ctx);
      if (removed.isErr()) return removed;
      if (company.peekEvents().length === 0) return Ok(undefined);
      return this.companies.save(company);
    });
  }
}
