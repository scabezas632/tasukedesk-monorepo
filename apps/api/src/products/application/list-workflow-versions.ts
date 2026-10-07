import { numberPageBounds, numberPageOf } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { WorkflowReader, WorkflowVersionSummary } from './ports/workflow.reader.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface ListWorkflowVersionsQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface WorkflowVersionPage {
  readonly items: readonly WorkflowVersionSummary[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListWorkflowVersionsError = ProductAdministrationNotAllowedError | InvalidListQueryError;

/**
 * The versions of the workflow of a product, newest first, a page at a time (docs/04 "Administración de la configuración"): the flow is configuration of the product, so it
 * is read by whoever may configure it, the PRODUCT_ADMIN of it. The policy decides before anything is read, so a product that does not exist is no oracle for outsiders; the id
 * is the caller's text, so any spelling of a valid id finds the product. The pages are keyset pages on the number of the version. It writes nothing.
 */
export class ListWorkflowVersions {
  constructor(
    private readonly reader: WorkflowReader,
    private readonly policy: ProductConfigurationPolicy,
  ) {}

  async execute(query: ListWorkflowVersionsQuery): Promise<Result<WorkflowVersionPage, ListWorkflowVersionsError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const bounds = numberPageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));

    const rows = await this.reader.page({ productId, limit: bounds.limit + 1, ...(bounds.after === undefined ? {} : { after: bounds.after }) });
    return Ok(numberPageOf(rows, bounds.limit));
  }
}
