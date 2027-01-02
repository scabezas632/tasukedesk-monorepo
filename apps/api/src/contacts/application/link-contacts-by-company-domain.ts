import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { normalizeDomain } from '../domain/company-domain.js';
import type { CompanyRepository } from '../domain/company.repository.js';
import { ContactCompanyChangeReason } from '../domain/contact.js';
import { ContactAlreadyExistsError } from '../domain/contact.errors.js';
import type { ContactRepository } from '../domain/contact.repository.js';
import { loadContact } from './load-contact.js';

export interface LinkContactsByCompanyDomainCommand {
  /** Only the system links by domain: the reaction to `contacts.company-domain-added`, never a person's command (ADR-0092 §1). */
  readonly actor: Extract<ActorRef, { readonly type: 'SYSTEM' }>;
  readonly companyId: string;
  readonly domain: string;
  readonly correlationId?: string;
  readonly causationId?: string;
}

/** How many contact ids are read per page of the walk. The walk is by id, so a contact that is linked never moves the next page. */
const WALK_PAGE = 100;

/**
 * ADR-0092 §1 (amends ADR-0032, step 4): once a domain is added to a company, the contacts whose address has EXACTLY that domain and no company are linked to it.
 * The domain only fills a gap: a contact with a company keeps it. The owner of the domain is read again first, so a domain removed or moved to another company before
 * the event is processed links nobody. The walk goes by pages of ids, and each contact is linked in its own unit of work, re-checked on load, with its own
 * `contacts.contact-company-changed` (`reason: DOMAIN_ADDED`): a replay, or a contact linked meanwhile by another writer, changes nothing. A conflict is returned so that
 * the caller retries; what was already linked stays linked and is skipped on the retry. Logs ids, the company's domain and the count, never an address (golden rule 7).
 *
 * The owner is read once per page, not per contact: a domain removed or moved while a page is walked can still link the rest of that page (at most `pageSize - 1`
 * contacts) to the company that had it a moment before. That is the narrow race ADR-0092 §1 accepts: those contacts would have been linked had the event run a
 * moment earlier, and removing a domain unlinks nobody (ADR-0032). A check per contact would double the reads of every walk for that window alone. The cursor is the
 * last id of each page whatever happened to its contacts, so the contacts it skips (and that stay without company, in the listing) are never read again.
 */
export class LinkContactsByCompanyDomain {
  constructor(
    private readonly contacts: ContactRepository,
    private readonly companies: CompanyRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly logger: AppLogger,
    private readonly pageSize: number = WALK_PAGE,
  ) {}

  async execute(command: LinkContactsByCompanyDomainCommand): Promise<Result<{ linked: number }, ConcurrencyError>> {
    const domain = normalizeDomain(command.domain);
    const companyId = canonicalUuid(command.companyId);
    if (domain === undefined || companyId === undefined) return Ok({ linked: 0 });
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId, causationId: command.causationId });
    let linked = 0;
    let afterId: string | undefined;
    for (;;) {
      if (!(await this.ownsDomain(companyId, domain))) break; // removed or moved meanwhile: nobody more is linked to a company that no longer has it
      const ids = await this.contacts.idsWithoutCompanyByDomain(domain, { limit: this.pageSize, ...(afterId === undefined ? {} : { afterId }) });
      for (const id of ids) {
        const outcome = await this.linkOne(id, companyId, domain, ctx);
        if (outcome.isErr()) return outcome;
        if (outcome.unwrap()) linked += 1;
      }
      if (ids.length < this.pageSize) break;
      afterId = ids[ids.length - 1];
    }
    this.logger.info('contacts_linked_by_company_domain', { companyId, domain, linked });
    return Ok({ linked });
  }

  private async ownsDomain(companyId: string, domain: string): Promise<boolean> {
    const owner = await this.companies.findByDomain(domain);
    return owner.isSome() && owner.unwrap().id === companyId;
  }

  /** `true` when this contact was linked. A contact that is gone, has a company now or another domain, or whose data are frozen (ADR-0191 §5), is left as it is. */
  private async linkOne(contactId: string, companyId: string, domain: string, ctx: DomainContext): Promise<Result<boolean, ConcurrencyError>> {
    return this.unitOfWork.run(async (): Promise<Result<boolean, ConcurrencyError>> => {
      const loaded = await loadContact(this.contacts, contactId);
      if (loaded.isErr()) return Ok(false);
      const contact = loaded.unwrap();
      if (contact.companyId !== null || contact.emailDomain !== domain || contact.frozen) return Ok(false);
      const changed = contact.changeCompany(companyId, ContactCompanyChangeReason.DOMAIN_ADDED, ctx);
      if (changed.isErr()) {
        // A canonical id never fails it; should the aggregate refuse anyway, it is said by ids and the code instead of passing unseen.
        this.logger.warn('contact_domain_link_skipped', { code: changed.unwrapErr().code, contactId, companyId });
        return Ok(false);
      }
      const saved = await this.contacts.save(contact);
      if (saved.isOk()) return Ok(true);
      const error = saved.unwrapErr();
      if (error instanceof ContactAlreadyExistsError) {
        // Changing the company touches no unique field; a duplicate is another contact's problem, and no retry of this event solves it.
        this.logger.warn('contact_domain_link_skipped', { code: error.code, contactId, companyId });
        return Ok(false);
      }
      return Err(error);
    });
  }
}
