import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { normalizeDomain } from '../domain/company-domain.js';
import { CompanySuggestionNotFoundError } from '../domain/company.errors.js';
import type { CompanyAdministrationNotAllowedError } from '../domain/company.errors.js';
import { companySuggestionDecisionOf } from '../domain/company-suggestion.js';
import type { CompanyAdministrationPolicy } from './company-administration.policy.js';
import type { CompanySuggestionStore } from './ports/company-suggestion.store.js';

export interface DismissCompanySuggestionCommand {
  readonly actor: ActorRef;
  /** In any form it is typed (`@ACME.example.com` is fine): the domain is normalized as a company domain. */
  readonly domain: string;
  readonly correlationId?: string;
}

export type DismissCompanySuggestionError = CompanyAdministrationNotAllowedError | CompanySuggestionNotFoundError;

/**
 * ADR-0092 §3, §5: the organization admin dismisses the suggestion of a domain, which is no longer suggested (it is the exclusion of domains of HubSpot, without a
 * global setting) until they restore it, whatever happens to its contacts meanwhile. Idempotent: a dismissed one records nothing. The dismissal and its fact
 * (`contacts.company-suggestion-dismissed`, by the id of the suggestion, in the admin's name) are written in one unit of work. 404 for a domain that is no
 * suggestion, or what is not a domain, which is never repeated.
 */
export class DismissCompanySuggestion {
  constructor(
    private readonly store: CompanySuggestionStore,
    private readonly events: EventRecorder,
    private readonly policy: CompanyAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: DismissCompanySuggestionCommand): Promise<Result<void, DismissCompanySuggestionError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const domain = normalizeDomain(command.domain);
    const found = domain === undefined ? undefined : await this.store.find(domain);
    if (domain === undefined || found === undefined || found.isNone()) return Err(new CompanySuggestionNotFoundError());
    const row = found.unwrap();
    if (row.dismissed) return Ok(undefined);
    if (row.contactCount < 1) return Err(new CompanySuggestionNotFoundError()); // never stored (only a dismissed row is kept at 0); a guard, not a case
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, never>> => {
      if (await this.store.markDismissed(domain, true)) await this.events.record([companySuggestionDecisionOf('DISMISSED', row.id, ctx)]);
      return Ok(undefined);
    });
  }
}
