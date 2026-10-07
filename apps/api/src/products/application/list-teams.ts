import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { TeamReader, TeamRow } from './ports/team.reader.js';
import type { ProductMemberReadPolicy } from './product-member-read.policy.js';

export interface ListTeamsQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface TeamPage {
  readonly items: readonly TeamRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListTeamsError = ProductAdministrationNotAllowedError | InvalidListQueryError;

/**
 * The teams of a product, newest first, a page at a time (docs/04 "Administración de la configuración"): teams are configuration of the product, so they are read by whoever
 * read by everybody who holds a role in the product (`ProductMemberReadPolicy`, ADR-0038). The policy decides before anything is read, so a product that does not exist is no oracle for
 * outsiders; the id is the caller's text, so any spelling of a valid id finds the product. The pages are keyset pages on the id, which no write changes. It writes nothing.
 */
export class ListTeams {
  constructor(
    private readonly reader: TeamReader,
    private readonly policy: ProductMemberReadPolicy,
  ) {}

  async execute(query: ListTeamsQuery): Promise<Result<TeamPage, ListTeamsError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));

    const rows = await this.reader.page({ productId, limit: bounds.limit + 1, ...(bounds.after === undefined ? {} : { after: bounds.after }) });
    return Ok(pageOf(rows, bounds.limit));
  }
}
