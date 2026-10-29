import { contactsEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { FollowContactCompanyByDomain } from '../../application/follow-contact-company-by-domain.js';

const COMPANY_CHANGED = 'contacts.contact-company-changed';
const REASON = 'company-domain';

/**
 * Ticketing's reaction to a contact linked to a company because a domain was added to it (ADR-0092 §2): the contact's tickets without a company take it, as the
 * system, not as the admin who added the domain. Every other change of a contact's company (a claim, a domain at resolution, an admin's link, a link made from a
 * ticket, an unlink, a v1 row without a reason) leaves the tickets alone (ADR-0060 §4). It only translates the event into a command of the system (golden rule 3);
 * `FollowContactCompanyByDomain` decides. A replay changes nothing more. A payload that breaks its contract fails for good, without echoing it; a conflict is thrown
 * so that the dispatcher retries.
 */
export class TicketCompanyDomainHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-company-domain-follow';
  readonly eventTypes = [COMPANY_CHANGED] as const;

  constructor(private readonly follow: FollowContactCompanyByDomain) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = contactsEventSchemas[COMPANY_CHANGED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${COMPANY_CHANGED} breaks its contract`, 'INVALID_PAYLOAD');
    const { contactId, to, reason } = payload.data;
    if (reason !== 'DOMAIN_ADDED' || to === null) return;
    const result = await this.follow.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      contactId,
      companyId: to,
      correlationId: event.correlationId,
      causationId: event.id,
    });
    if (result.isErr()) throw result.unwrapErr();
  }
}
