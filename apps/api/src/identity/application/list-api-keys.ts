import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidListQueryError } from '../domain/identity.errors.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { ApiKeyAdministrationPolicy } from './api-key-administration.policy.js';
import type { ApiKeyReader, ApiKeyRow } from './ports/api-key.reader.js';

export interface ListApiKeysQuery {
  readonly actor: ActorRef;
  /** Only the keys of this product. */
  readonly productId?: string;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface ApiKeyPage {
  readonly items: readonly ApiKeyRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListApiKeysError = InsufficientRoleError | InvalidListQueryError;

/**
 * The API keys, newest first, a page at a time: platform administration (ADR-0017), so the policy decides before anything is read and a non-admin learns nothing (a
 * PRODUCT_ADMIN does not read the keys of their own product, and no service reads keys). It writes nothing and reads no secret (golden rule 10): see `ApiKeyRow`.
 */
export class ListApiKeys {
  constructor(
    private readonly reader: ApiKeyReader,
    private readonly policy: ApiKeyAdministrationPolicy,
  ) {}

  async execute(query: ListApiKeysQuery): Promise<Result<ApiKeyPage, ListApiKeysError>> {
    const allowed = this.policy.check(query.actor);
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
