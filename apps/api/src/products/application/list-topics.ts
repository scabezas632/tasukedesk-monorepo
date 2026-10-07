import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { TopicReader, TopicRow } from './ports/topic.reader.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface ListTopicsQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface TopicPage {
  readonly items: readonly TopicRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListTopicsError = ProductAdministrationNotAllowedError | InvalidListQueryError;

/**
 * The topics of a product, archived ones included, newest first, a page at a time (docs/04 "Administración de la configuración"): topics are configuration of the product, so
 * they are read by whoever may configure it, the PRODUCT_ADMIN of it. The policy decides before anything is read, so a product that does not exist is no oracle for outsiders;
 * the id is the caller's text, so any spelling of a valid id finds the product. The pages are keyset pages on the id, which no write changes. It writes nothing.
 */
export class ListTopics {
  constructor(
    private readonly reader: TopicReader,
    private readonly policy: ProductConfigurationPolicy,
  ) {}

  async execute(query: ListTopicsQuery): Promise<Result<TopicPage, ListTopicsError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));

    const rows = await this.reader.page({ productId, limit: bounds.limit + 1, ...(bounds.after === undefined ? {} : { after: bounds.after }) });
    return Ok(pageOf(rows, bounds.limit));
  }
}
