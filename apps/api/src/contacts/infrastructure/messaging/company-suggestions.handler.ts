import { contactsEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { RefreshCompanySuggestion, RefreshCompanySuggestionCommand } from '../../application/refresh-company-suggestion.js';

const CONTACT_CREATED = 'contacts.contact-created';
const CONTACT_DETAILS_CHANGED = 'contacts.contact-details-changed';
const CONTACT_COMPANY_CHANGED = 'contacts.contact-company-changed';
const DOMAIN_ADDED = 'contacts.company-domain-added';
const DOMAIN_REMOVED = 'contacts.company-domain-removed';

type Listened = typeof CONTACT_CREATED | typeof CONTACT_DETAILS_CHANGED | typeof CONTACT_COMPANY_CHANGED | typeof DOMAIN_ADDED | typeof DOMAIN_REMOVED;

/**
 * ADR-0092 §3: keeps the read model of the suggestions of companies by counting a domain again on every event that can change it: a contact created, its address
 * or its company changed (any reason), a domain added to or removed from a company. The events of a contact name the contact only, so its domain is the one its
 * address has now (`RefreshCompanySuggestion`). Every recount writes a whole number, so a redelivered or reordered event converges; the inbox is not what makes it
 * idempotent. The `contacts.contact-company-changed` payload is parsed with the version 1 contract, whose `reason` is optional: it reads the version 2 rows too,
 * and the reason does not matter here. A payload that breaks its contract fails for good, without echoing it.
 */
export class CompanySuggestionsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'contacts-company-suggestions';
  readonly eventTypes = [CONTACT_CREATED, CONTACT_DETAILS_CHANGED, CONTACT_COMPANY_CHANGED, DOMAIN_ADDED, DOMAIN_REMOVED] as const;

  constructor(private readonly refresh: RefreshCompanySuggestion) {}

  async handle(event: EventEnvelope): Promise<void> {
    await this.refresh.execute(this.commandOf(event));
  }

  private commandOf(event: EventEnvelope): RefreshCompanySuggestionCommand {
    const type = event.type as Listened;
    switch (type) {
      case DOMAIN_ADDED:
      case DOMAIN_REMOVED:
        return { domain: this.parse(type, event).domain };
      case CONTACT_CREATED:
      case CONTACT_DETAILS_CHANGED:
      case CONTACT_COMPANY_CHANGED:
        return { contactId: this.parse(type, event).contactId };
      default:
        throw new PermanentHandlerError('The event is not one this consumer listens to', 'UNEXPECTED_EVENT');
    }
  }

  private parse<T extends Listened>(type: T, event: EventEnvelope): ReturnType<(typeof contactsEventSchemas)[T]['parse']> {
    const payload = contactsEventSchemas[type].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD');
    return payload.data as ReturnType<(typeof contactsEventSchemas)[T]['parse']>;
  }
}
