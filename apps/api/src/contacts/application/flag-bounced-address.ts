import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ContactBounceCode } from '../domain/contact.js';
import type { ContactAlreadyExistsError } from '../domain/contact.errors.js';
import type { ContactRepository } from '../domain/contact.repository.js';
import { loadContact } from './load-contact.js';
import type { ContactTicketPresenceReader } from './ports/contact-ticket-presence.reader.js';

export interface FlagBouncedAddressCommand {
  /** Only the system flags a contact: the reaction to `ticketing.reply-bounced`, never a person's command. */
  readonly actor: Extract<ActorRef, { readonly type: 'SYSTEM' }>;
  readonly contactId: string;
  /** The ticket of the reply that bounced: its replies' `To` is read from it (the event never carries the address, golden rule 7). */
  readonly ticketId: string;
  readonly code: ContactBounceCode;
  /** When ticketing recorded the bounce: what orders it against the flag and its last clearing. */
  readonly bouncedAt: Date;
  readonly correlationId?: string;
  readonly causationId?: string;
}

/**
 * ADR-0061 §8: flags the contact whose reply bounced, when the reply went to the contact's CURRENT address. The address is read from the ticket through a port
 * (`replyRecipientOfTicket`) and compared inside the aggregate, so nothing personal travels in an event. A contact or a ticket that does not exist flags nothing:
 * there is nothing to mark. Idempotent: the aggregate ignores a bounce that is not newer than its flag and its last clearing.
 */
export class FlagBouncedAddress {
  constructor(
    private readonly contacts: ContactRepository,
    private readonly tickets: ContactTicketPresenceReader,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: FlagBouncedAddressCommand): Promise<Result<{ flagged: boolean }, ConcurrencyError | ContactAlreadyExistsError>> {
    const recipient = await this.tickets.replyRecipientOfTicket(command.ticketId);
    if (recipient.isNone()) return Ok({ flagged: false });
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId, causationId: command.causationId });
    return this.unitOfWork.run(async (): Promise<Result<{ flagged: boolean }, ConcurrencyError | ContactAlreadyExistsError>> => {
      const loaded = await loadContact(this.contacts, command.contactId);
      if (loaded.isErr()) return Ok({ flagged: false });
      const contact = loaded.unwrap();
      const outcome = contact.flagBouncedAddress({ email: recipient.unwrap(), code: command.code, at: command.bouncedAt }, ctx);
      if (!outcome.flagged) return Ok(outcome);
      const saved = await this.contacts.save(contact);
      return saved.isErr() ? saved : Ok(outcome);
    });
  }
}
