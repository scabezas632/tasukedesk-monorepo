import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductGroupMembershipReader } from './ports/product-group-membership.reader.js';
import type { TicketMoveTargetsReader } from './ports/ticket-move-targets.reader.js';

export interface TicketMoveTargetTopic {
  readonly id: string;
  readonly name: string;
  readonly parentTopicId: string | null;
  readonly depth: number;
}

export interface TicketMoveTarget {
  readonly id: string;
  readonly name: string;
  readonly topics: readonly TicketMoveTargetTopic[];
}

export interface TicketMoveTargets {
  readonly items: readonly TicketMoveTarget[];
}

const byName = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * ADR-0095 section 2: the products a ticket may be moved to, to choose the destination: the products of the organization that take tickets, by name, each with its
 * active topics by level and by name within a level (parents before their children). The mover needs no role in the destination, so any agent of the organization
 * reads them: they show what a product is called and how its topics are named, nothing of its tickets (the same exposure as the targets of an internal request,
 * ADR-0110 section 2). Whether the agent may move a given ticket is `MoveTicketToProduct`'s policy, which knows the ticket; the ticket's own product is in the list
 * and the panel leaves it out. Any other actor is refused. It writes nothing.
 *
 * ADR-0116 §13: with the `groupId` of a ticket that entered through a product group, only the products that are members of that group now (a move or a split
 * into another product goes nowhere else); none for a group that does not exist or a value that is not an id. The group itself is not named.
 */
export class ListTicketMoveTargets {
  constructor(
    private readonly reader: TicketMoveTargetsReader,
    private readonly groups: ProductGroupMembershipReader,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly groupId?: string }): Promise<Result<TicketMoveTargets, ProductAdministrationNotAllowedError>> {
    if (query.actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
    const members = await this.membersOf(query.groupId);
    const rows = (await this.reader.list()).filter((row) => members === undefined || members.has(row.id));
    const items = rows
      .sort((a, b) => byName.compare(a.name, b.name) || byId(a, b))
      .map((row) => ({
        id: row.id,
        name: row.name,
        topics: [...row.topics]
          .sort((a, b) => a.depth - b.depth || byName.compare(a.name, b.name) || byId(a, b))
          .map(({ id, name, parentTopicId, depth }) => ({ id, name, parentTopicId, depth })),
      }));
    return Ok({ items });
  }

  /** The current members of the group, or `undefined` when no group was named (every product). */
  private async membersOf(groupId: string | undefined): Promise<ReadonlySet<string> | undefined> {
    if (groupId === undefined) return undefined;
    const id = canonicalUuid(groupId);
    return new Set(id === undefined ? [] : await this.groups.membersOf(id));
  }
}
