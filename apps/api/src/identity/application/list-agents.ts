import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidListQueryError } from '../domain/identity.errors.js';
import type { InsufficientRoleError, SelfAdministrationNotAllowedError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import type { AgentReader, AgentRow } from './ports/agent.reader.js';

export interface ListAgentsQuery {
  readonly actor: ActorRef;
  /** Only the agents that hold a role in this product. */
  readonly productId?: string;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface AgentPage {
  readonly items: readonly AgentRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListAgentsError = InsufficientRoleError | SelfAdministrationNotAllowedError | InvalidListQueryError;

/**
 * The agents, newest first, a page at a time (docs/04 "Administración"): platform administration (ADR-0017), so the policy decides before anything is read and a
 * non-admin learns nothing. The pages are keyset pages on the id, which no write changes, and a page asks the store for one row more than it shows to know whether
 * there is a next one. It writes nothing and reads no personal data: see `AgentRow`.
 */
export class ListAgents {
  constructor(
    private readonly reader: AgentReader,
    private readonly policy: AgentAdministrationPolicy,
  ) {}

  async execute(query: ListAgentsQuery): Promise<Result<AgentPage, ListAgentsError>> {
    const allowed = this.policy.check(query.actor, 'LIST_AGENTS');
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const productId = query.productId === undefined ? undefined : canonicalUuid(query.productId);
    if (query.productId !== undefined && productId === undefined) return Err(new InvalidListQueryError('productId'));

    const rows = await this.reader.page({
      limit: bounds.limit + 1,
      ...(bounds.after === undefined ? {} : { after: bounds.after }),
      ...(productId === undefined ? {} : { productId }),
    });
    return Ok(pageOf(rows, bounds.limit));
  }
}
