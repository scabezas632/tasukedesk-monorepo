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
import type { RefreshCompanySuggestion } from './refresh-company-suggestion.js';

export interface RestoreCompanySuggestionCommand {
  readonly actor: ActorRef;
  /** In any form it is typed (`@ACME.example.com` is fine): the domain is normalized as a company domain. */
  readonly domain: string;
  readonly correlationId?: string;
}

export type RestoreCompanySuggestionError = CompanyAdministrationNotAllowedError | CompanySuggestionNotFoundError;

/**
 * ADR-0092 §3, §5: the organization admin restores a dismissed suggestion, which is suggested again while its domain has contacts without company. Idempotent: one
 * that is not dismissed records nothing. The change, its fact (`contacts.company-suggestion-restored`, by the id of the suggestion, in the admin's name) and a
 * recount of the domain (`RefreshCompanySuggestion`) are written in one unit of work: the restored row shows the number its contacts have now, and one whose
 * contacts are gone (a company took the domain, they all changed address) is removed with the restore, since the store keeps a row at 0 only while it is
 * dismissed. The decision is still recorded, and the answer is the same; restoring it again answers 404, as for any domain that is no suggestion. 404 for a
 * domain that is no suggestion, or what is not a domain, which is never repeated.
 */
export class RestoreCompanySuggestion {
  constructor(
    private readonly store: CompanySuggestionStore,
    private readonly refresh: RefreshCompanySuggestion,
    private readonly events: EventRecorder,
    private readonly policy: CompanyAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RestoreCompanySuggestionCommand): Promise<Result<void, RestoreCompanySuggestionError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const domain = normalizeDomain(command.domain);
    const found = domain === undefined ? undefined : await this.store.find(domain);
    if (domain === undefined || found === undefined || found.isNone()) return Err(new CompanySuggestionNotFoundError());
    const row = found.unwrap();
    if (!row.dismissed) return Ok(undefined);
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, never>> => {
      if (await this.store.markDismissed(domain, false)) await this.events.record([companySuggestionDecisionOf('RESTORED', row.id, ctx)]);
      await this.refresh.execute({ domain }); // after the dismissal is lifted: a count of 0 now removes the row instead of keeping it
      return Ok(undefined);
    });
  }
}
