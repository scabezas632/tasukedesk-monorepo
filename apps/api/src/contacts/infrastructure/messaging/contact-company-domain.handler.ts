import { contactsEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { LinkContactsByCompanyDomain } from '../../application/link-contacts-by-company-domain.js';

const DOMAIN_ADDED = 'contacts.company-domain-added';
const REASON = 'company-domain';

/**
 * Contacts' reaction to a domain added to a company (ADR-0092 §1): links the contacts of that domain without company, outside the admin's request and as the
 * system, not as the admin who added it. It only translates the event into a command of the system (golden rule 3); `LinkContactsByCompanyDomain` decides. A
 * replay links nobody more (a linked contact no longer has "no company"). A payload that breaks its contract fails for good, without echoing it; a conflict is
 * thrown so that the dispatcher retries.
 */
export class ContactCompanyDomainHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'contacts-company-domain-link';
  readonly eventTypes = [DOMAIN_ADDED] as const;

  constructor(private readonly link: LinkContactsByCompanyDomain) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = contactsEventSchemas[DOMAIN_ADDED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${DOMAIN_ADDED} breaks its contract`, 'INVALID_PAYLOAD');
    const result = await this.link.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      companyId: payload.data.companyId,
      domain: payload.data.domain,
      correlationId: event.correlationId,
      causationId: event.id,
    });
    if (result.isErr()) throw result.unwrapErr();
  }
}
