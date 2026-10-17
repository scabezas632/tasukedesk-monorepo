import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { FlagBouncedAddress } from '../../application/flag-bounced-address.js';
import { ContactAlreadyExistsError } from '../../domain/contact.errors.js';

const BOUNCED = 'ticketing.reply-bounced';
const REASON = 'contacts-bounced-address';

/**
 * Contacts' reaction to a bounced reply (ADR-0061 §8): flags the contact's address, dated when ticketing recorded the bounce. It only translates the event into a
 * command of the system (golden rule 3); `FlagBouncedAddress` decides. The inbox keeps one effect per event, and the aggregate ignores a bounce it already has. A
 * payload that breaks its contract, or a contact that conflicts with another one (no retry changes that), fails for good, without echoing it; a conflict (a lost race) is
 * thrown so that the dispatcher retries.
 */
export class ContactBouncedAddressHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'contacts-bounced-address';
  readonly eventTypes = [BOUNCED] as const;

  constructor(private readonly flag: FlagBouncedAddress) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = ticketingEventSchemas[BOUNCED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${BOUNCED} breaks its contract`, 'INVALID_PAYLOAD');
    const { contactId, ticketId, reason } = payload.data;
    const result = await this.flag.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      contactId,
      ticketId,
      code: reason,
      bouncedAt: event.occurredAt,
      correlationId: event.correlationId,
      causationId: event.id,
    });
    if (result.isOk()) return;
    const error = result.unwrapErr();
    if (error instanceof ContactAlreadyExistsError) throw new PermanentHandlerError('The bounced contact conflicts with another contact', error.code);
    throw error;
  }
}
