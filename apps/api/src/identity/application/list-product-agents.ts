import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import { hasAtLeast } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import type { ProductMemberReadPolicy } from '../../shared/kernel/product-member-read.policy.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidListQueryError } from '../domain/identity.errors.js';
import type { AgentAvatar } from '../domain/agent-avatar.js';
import type { AgentReader, AgentRow } from './ports/agent.reader.js';

export interface ListProductAgentsQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

/** What a member of a product reads of a colleague (ADR-0038): who they are, their image (ADR-0102 §8) and whether they work. Not an `AgentRow`: no roles, platform mark or providers. */
export interface ProductAgentRow {
  readonly id: string;
  readonly displayName: string;
  readonly active: boolean;
  readonly avatar: AgentAvatar | null;
  /** ADR-0121 §4, §5: active and with at least `AGENT` in THIS product, so the pickers may offer them. A VIEWER is listed, never assignable. */
  readonly assignable: boolean;
}

export interface ProductAgentPage {
  readonly items: readonly ProductAgentRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListProductAgentsError = ProductAdministrationNotAllowedError | InvalidListQueryError;

/**
 * The agents that hold a role in a product, as any member of that product reads them (ADR-0038, extending ADR-0036): a reduced directory (id, display name, active) so that the
 * panel can put a name on the ids of the tickets, the teams and the messages. The administrators' view of an agent (`GET /v1/agents`) is untouched. The caller must hold a
 * role in THIS product (`ProductMemberReadPolicy`, the rule of every read of a product's configuration, refused with the same `PRODUCT_ADMINISTRATION_NOT_ALLOWED`): the platform
 * mark alone grants nothing (ADR-0017), a role elsewhere neither, and the check comes before anything is read so a product that does not exist is no oracle for outsiders. Deactivated agents are listed, marked inactive: the tickets they worked still name them. The pages are keyset pages on the id. It writes
 * nothing and reads no personal data: the store hands over the whole `AgentRow` (never the e-mail) and this keeps four fields of it, plus whether the agent is assignable
 * in THIS product (ADR-0121 §5: every role holder is listed, VIEWER included, and only the active ones with at least AGENT are offered as assignees; never the role).
 */
export class ListProductAgents {
  constructor(
    private readonly reader: AgentReader,
    private readonly policy: ProductMemberReadPolicy,
  ) {}

  async execute(query: ListProductAgentsQuery): Promise<Result<ProductAgentPage, ListProductAgentsError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));

    const rows = await this.reader.page({ productId, limit: bounds.limit + 1, ...(bounds.after === undefined ? {} : { after: bounds.after }) });
    const page = pageOf(rows, bounds.limit);
    const assignable = (row: AgentRow): boolean => row.active && row.memberships.some((m) => m.productId === productId && hasAtLeast(m.role, 'AGENT'));
    return Ok({ items: page.items.map((row) => ({ id: row.id, displayName: row.displayName, active: row.active, avatar: row.avatar, assignable: assignable(row) })), nextCursor: page.nextCursor });
  }
}
