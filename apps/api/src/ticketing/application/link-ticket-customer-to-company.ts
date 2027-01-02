import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { CustomerCompanyLinkNotAllowedError, InvalidTicketDataError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { LinkedCompanyNotFoundError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { ContactCompanyLinker } from './ports/contact-company.linker.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketListReader } from './ports/ticket-list.reader.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface LinkTicketCustomerToCompanyCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  /** The ticket the admin acts from; its customer is the contact that gets linked (the request never names a contact: it is personal data). */
  readonly ticketId: string;
  /** `null` unlinks. */
  readonly companyId: string | null;
  /** Also update the snapshot of the other open tickets of the customer in the product. Only with a company. */
  readonly includeOtherOpenTickets?: boolean;
  readonly correlationId?: string;
}

export type LinkTicketCustomerToCompanyError =
  | TicketNotFoundError | CustomerCompanyLinkNotAllowedError | LinkedCompanyNotFoundError | InvalidTicketDataError | TicketNotModifiableError | TicketAlreadyExistsError | ConcurrencyError;

/** How many open tickets are loaded and saved per read of the walk. The walk is by id, so a ticket that is saved never moves the next page. */
const WALK_PAGE = 100;

/**
 * `LinkTicketCustomerToCompany` (ADR-0041, which amends the snapshot rule of ADR-0034 for the company field): a PRODUCT_ADMIN links the customer of a ticket to a company from the ticket.
 * Three things happen in ONE unit of work: the contact is linked through the `ContactCompanyLinker` port (the contacts context keeps its own invariants and its audit), the snapshot of THIS
 * ticket follows, and, only when the admin asked, so does the snapshot of the other open tickets of that customer in the product. Open is a status category other than SOLVED and CLOSED, and
 * not discarded: those are never rewritten. The ones the actor may see are the only ones read (the scope is part of the query). Unlinking updates the ticket it is made from and nothing else:
 * the other tickets keep the company they had when they were opened or last linked. A CLOSED or DISCARDED ticket the admin acts from is immutable, so the contact is linked and the ticket is
 * left as it is. The events carry the ticket, its product and the two companies by id. Each ticket whose company changes recomputes its SLA clocks with the policy of
 * the new company in the same unit of work (ADR-0060 §5; its open escalations follow `ticketing.ticket-company-changed`).
 */
export class LinkTicketCustomerToCompany {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly list: TicketListReader,
    private readonly contacts: ContactCompanyLinker,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The customer's SLA clocks (ADR-0058), recomputed with the new company's policy (ADR-0060 §5). */
    private readonly sla: TicketSlaKeeper,
  ) {}

  async execute(command: LinkTicketCustomerToCompanyCommand): Promise<Result<void, LinkTicketCustomerToCompanyError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, LinkTicketCustomerToCompanyError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (this.access.viewerOf(command.actor, ticket).isNone()) return Err(new TicketNotFoundError());
      if (!this.access.canLinkCustomerCompany(command.actor, ticket)) return Err(new CustomerCompanyLinkNotAllowedError());
      const includeOthers = command.includeOtherOpenTickets === true;
      if (includeOthers && command.companyId === null) return Err(new InvalidTicketDataError('includeOtherOpenTickets'));
      const productId = ticket.productId as string; // the policy only lets a ticket with a product through

      const linked = await this.contacts.link({ actor: command.actor, productId, contactId: ticket.contactId, companyId: command.companyId, correlationId: command.correlationId });
      if (linked.isErr()) return linked;

      const here = await this.follow(ticket, command.companyId, ctx);
      if (here.isErr()) return here;
      if (!includeOthers) return Ok(undefined);

      return this.followOthers(command.actor, ticket, productId, command.companyId, ctx);
    });
  }

  /** Puts the company in the snapshot of one ticket and saves it. A ticket that cannot take it (CLOSED, DISCARDED) is left alone; the rest of the outcomes are errors. */
  private async follow(ticket: Ticket, companyId: string | null, ctx: DomainContext): Promise<Result<void, InvalidTicketDataError | TicketAlreadyExistsError | ConcurrencyError>> {
    const changed = ticket.changeContactCompany(companyId, await categoryOfTicket(this.statuses, ticket), ctx);
    if (changed.isErr()) {
      const error = changed.unwrapErr();
      return error instanceof InvalidTicketDataError ? Err(error) : Ok(undefined); // not modifiable: never rewritten
    }
    if (ticket.peekEvents().length === 0) return Ok(undefined); // the company it already has: nothing to write
    await this.sla.retargetForCompany(ticket, ctx); // ADR-0060 §5: the policy of the new company, from the start of the clocks
    return this.tickets.save(ticket);
  }

  private async followOthers(
    actor: ActorRef,
    from: Ticket,
    productId: string,
    companyId: string | null,
    ctx: DomainContext,
  ): Promise<Result<void, InvalidTicketDataError | TicketAlreadyExistsError | ConcurrencyError>> {
    const scope = this.access.listScopeOf(actor);
    if (scope === undefined) return Ok(undefined);
    let afterId: string | undefined;
    for (;;) {
      const ids = await this.list.openIdsOfContact({ scope, contactId: from.contactId, productId, excludeTicketId: from.id, limit: WALK_PAGE, ...(afterId === undefined ? {} : { afterId }) });
      for (const id of ids) {
        const other = await loadTicket(this.tickets, id);
        if (other.isErr()) continue; // gone since it was listed
        const followed = await this.follow(other.unwrap(), companyId, ctx);
        if (followed.isErr()) return followed;
      }
      if (ids.length < WALK_PAGE) return Ok(undefined);
      afterId = ids[ids.length - 1];
    }
  }
}
