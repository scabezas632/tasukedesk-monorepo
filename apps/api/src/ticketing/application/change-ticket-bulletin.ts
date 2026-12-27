import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { BulletinNotAvailableError, TicketBulletinNotAllowedError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidTicketDataError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { BulletinDirectory } from './ports/bulletin.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface ChangeTicketBulletinCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** A published bulletin, as the caller typed it, in the place of the one the ticket has; `null`: none. */
  readonly bulletinId: string | null;
  readonly correlationId?: string;
}

/** `changed` is `false` when the ticket was already linked so and nothing was written: what a bulk action reports as unchanged (ADR-0084 §4). */
export interface ChangeTicketBulletinResult {
  readonly changed: boolean;
}

export type ChangeTicketBulletinError =
  | TicketNotFoundError
  | TicketBulletinNotAllowedError
  | BulletinNotAvailableError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/**
 * `ChangeTicketBulletin` (ADR-0173 §5): the help desk that owns a ticket links it to a bulletin of Shirase, or takes the link away. It is a mark on the ticket and nothing else:
 * no status, clock, notice nor message moves, and the customer never knows. Who only publishes bulletins has no part in it (§9): whoever does not see the ticket is told it does
 * not exist, and one who sees it from another team is refused.
 */
export class ChangeTicketBulletin {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly bulletins: Pick<BulletinDirectory, 'isPublished'>,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ChangeTicketBulletinCommand): Promise<Result<ChangeTicketBulletinResult, ChangeTicketBulletinError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<ChangeTicketBulletinResult, ChangeTicketBulletinError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (!this.access.canRead(command.actor, ticket)) return Err(new TicketNotFoundError());
      if (!this.access.canLinkToBulletin(command.actor, ticket)) return Err(new TicketBulletinNotAllowedError());

      // The state of the ticket and the no-op come first, as for its topic: only a real change asks about the bulletin, and a value that is not an id never does.
      const bulletinId = command.bulletinId === null ? null : (canonicalUuid(command.bulletinId) ?? command.bulletinId);
      const changed = ticket.changeBulletin(bulletinId, await categoryOfTicket(this.statuses, ticket), ctx);
      if (changed.isErr()) return changed;
      if (ticket.peekEvents().length === 0) return Ok({ changed: false });
      if (bulletinId !== null && !(await this.bulletins.isPublished(bulletinId))) return Err(new BulletinNotAvailableError());
      const saved = await this.tickets.save(ticket);
      return saved.isErr() ? saved : Ok({ changed: true });
    });
  }
}
