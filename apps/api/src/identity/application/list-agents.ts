import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { nameWords } from './agent-search.js';
import { InsufficientRoleError, InvalidListQueryError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import type { AgentInvitationStore } from './ports/agent-invitations.js';
import { withInvitations } from './ports/agent.reader.js';
import type { AdministeredAgentRow, AgentListCriteria, AgentReader, RoleApplication } from './ports/agent.reader.js';

export interface ListAgentsQuery {
  readonly actor: ActorRef;
  /** Only the agents that hold a role in this product. A PRODUCT_ADMIN must give it, and it must be a product they administer. */
  readonly productId?: string;
  /** ADR-0170 §9: the application that role is held in; DESK when it is not given. */
  readonly application?: RoleApplication;
  /**
   * A search (`POST /v1/agents/search`): `q` finds by name, and `productId` and `application` narrow each on its own (any application, any product). Without it the
   * filters are those of the listing.
   */
  readonly search?: { readonly q?: string };
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface AgentPage {
  readonly items: readonly AdministeredAgentRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListAgentsError = InsufficientRoleError | InvalidListQueryError;

const filtersOf = ({ search, application }: ListAgentsQuery, productId: string | undefined): Omit<AgentListCriteria, 'limit' | 'after'> => {
  // ADR-0173 §9: Shirase narrows on its own, listed or searched (a product with it was refused before).
  if (application === 'BULLETINS') return { holding: { application }, ...(search?.q === undefined ? {} : { words: nameWords(search.q) }) };
  if (search === undefined) return { ...(productId === undefined ? {} : { productId }), ...(application === undefined ? {} : { application }) };
  const holding = { ...(productId === undefined ? {} : { productId }), ...(application === undefined ? {} : { application }) };
  return { ...(Object.keys(holding).length === 0 ? {} : { holding }), ...(search.q === undefined ? {} : { words: nameWords(search.q) }) };
};

/**
 * The agents, newest first, a page at a time (docs/04 "Administración"). ADR-0017 and ADR-0036: a TENANT_ADMIN reads them all, optionally those of one product; a
 * PRODUCT_ADMIN reads the agents of a product they administer, so for them the product is required (422 naming `productId` otherwise) and one they do not administer is a 403
 * whether or not it exists. The policy decides before anything is read, and what a PRODUCT_ADMIN reads of an agent is cut to their products (`AgentReadScope`). The pages are keyset
 * pages on the id, which no write changes, and a page asks the store for one row more than it shows to know whether there is a next one. It writes nothing and reads no personal
 * data: see `AgentRow`. The live invitations of the page (ADR-0069 §11) are one more read, for the ids of that page.
 */
export class ListAgents {
  constructor(
    private readonly reader: AgentReader,
    private readonly policy: AgentAdministrationPolicy,
    private readonly invitations: Pick<AgentInvitationStore, 'expiriesOf'>,
    private readonly clock: Clock,
  ) {}

  async execute(query: ListAgentsQuery): Promise<Result<AgentPage, ListAgentsError>> {
    const scope = this.policy.readScope(query.actor);
    if (scope.isErr()) return scope;
    const readable = scope.unwrap();
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const productId = query.productId === undefined ? undefined : canonicalUuid(query.productId);
    if (query.productId !== undefined && productId === undefined) return Err(new InvalidListQueryError('productId'));
    if (query.application === 'BULLETINS' && query.productId !== undefined) return Err(new InvalidListQueryError('productId')); // no product in Shirase
    if (!readable.unrestricted) {
      if (query.productId === undefined) return Err(new InvalidListQueryError('productId'));
      if (!readable.covers(query.productId)) return Err(new InsufficientRoleError('PRODUCT_ADMIN'));
    }

    const rows = await this.reader.page({
      limit: bounds.limit + 1,
      ...(bounds.after === undefined ? {} : { after: bounds.after }),
      ...filtersOf(query, productId),
    });
    const page = pageOf(rows, bounds.limit);
    const items = page.items.map((row) => readable.view(row));
    const expiries = await this.invitations.expiriesOf(items.map((row) => row.id), this.clock.now());
    return Ok({ items: withInvitations(items, expiries), nextCursor: page.nextCursor });
  }
}
