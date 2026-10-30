import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TagChangeNotAllowedError, TagNotAvailableError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidTicketDataError, TicketAlreadyExistsError, TicketNotModifiableError, TicketTagLimitReachedError } from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import type { TagDirectory } from './ports/tag.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface ChangeTicketTagsCommand {
  /** An agent, authenticated with a Tasuke access token, or an automation of the ticket's product (ADR-0091 §5). */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** Tags of the ticket's product to add, as the caller typed them. */
  readonly add: readonly string[];
  /** Tags to remove, archived ones included. */
  readonly remove: readonly string[];
  readonly correlationId?: string;
}

/** `changed` is `false` when nothing entered or left and nothing was written (what a bulk action or a rule reports as unchanged); `tagIds` is the ticket's set after the change. */
export interface ChangeTicketTagsResult {
  readonly changed: boolean;
  readonly tagIds: readonly string[];
}

export type ChangeTicketTagsError =
  | TicketNotFoundError
  | TagChangeNotAllowedError
  | TagNotAvailableError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | TicketTagLimitReachedError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/** A spelling of an id becomes its canonical form; anything else stays as typed, for the aggregate to refuse as invalid data. */
const canonicalAll = (ids: readonly string[]): readonly string[] =>
  Array.isArray(ids) ? ((ids as readonly unknown[]).map((id) => (typeof id === 'string' ? (canonicalUuid(id) ?? id) : id)) as readonly string[]) : ids;

/**
 * `ChangeTicketTags` (ADR-0091 §2, docs/04): the help desk marks a ticket with tags of its product's catalog. It takes the tags to add and the tags to remove, never the whole set,
 * so that two agents tagging at once never undo each other. Who may: every agent with a role in the ticket's product, the same who change its topic and priority (ADR-0063 §2,
 * the policy); whoever does not see the ticket is told it does not exist, and one who sees it and may not is refused. Only ACTIVE tags of the ticket's product are added
 * (`TAG_NOT_AVAILABLE`); removing takes an archived one too, and asks nobody. Unlike the topic, a CLOSED or discarded ticket takes it: tagging is not work, so it never reopens the
 * ticket, moves its status or touches its clocks (product decision, 2026-10-29). The event and the history carry the tags by id (golden rule 7); a change that changes nothing
 * writes nothing.
 */
export class ChangeTicketTags {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly tags: TagDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ChangeTicketTagsCommand): Promise<Result<ChangeTicketTagsResult, ChangeTicketTagsError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<ChangeTicketTagsResult, ChangeTicketTagsError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (!this.access.canRead(command.actor, ticket)) return Err(new TicketNotFoundError()); // ADR-0063: whoever reads it, not only who works it
      if (!this.access.canChangeTags(command.actor, ticket)) return Err(new TagChangeNotAllowedError());

      // The no-op comes first, as for the topic: a tag the ticket already has writes nothing even when it was archived meanwhile, and only the tags that really enter ask
      // whether they are active tags of the product. A value that is not an id never reaches the directory.
      const changed = ticket.changeTags({ add: canonicalAll(command.add), remove: canonicalAll(command.remove) }, ctx);
      if (changed.isErr()) return changed;
      const { tagIds } = ticket.toSnapshot();
      if (ticket.peekEvents().length === 0) return Ok({ changed: false, tagIds });
      const { added } = changed.unwrap();
      if (added.length > 0) {
        const active = await this.tags.activeTagsOf(ticket.productId as string, added); // a ticket in triage was refused above: it has a product
        if (added.some((tagId) => !active.has(tagId))) return Err(new TagNotAvailableError());
      }
      const saved = await this.tickets.save(ticket);
      return saved.isErr() ? saved : Ok({ changed: true, tagIds });
    });
  }
}
