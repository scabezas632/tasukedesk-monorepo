import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import { WorkflowVersionNotFoundError } from '../domain/workflow.errors.js';
import type { WorkflowReader, WorkflowVersionRow } from './ports/workflow.reader.js';
import type { ProductMemberReadPolicy } from './product-member-read.policy.js';

export interface GetWorkflowVersionQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
  /** The caller's text: the number of the version as it arrives in a path. */
  readonly number: string;
}

export type GetWorkflowVersionError = ProductAdministrationNotAllowedError | WorkflowVersionNotFoundError;

/** A number of a version as text: whole, without sign, zeros or blanks, and safe (at most 15 digits). Anything else names no version. */
const VERSION_NUMBER = /^[1-9]\d{0,14}$/;

/**
 * One published version of the workflow, in full, as anybody who holds a role in its product reads it (ADR-0038: a ticket keeps the version it was created with). The policy decides before anything is read, so a product that does not exist is
 * no oracle for outsiders; the product id and the number are the caller's text, so any spelling of a valid id finds the product and what is not an id or a number never reaches
 * the store, nor does the error repeat it.
 */
export class GetWorkflowVersion {
  constructor(
    private readonly reader: WorkflowReader,
    private readonly policy: ProductMemberReadPolicy,
  ) {}

  async execute(query: GetWorkflowVersionQuery): Promise<Result<WorkflowVersionRow, GetWorkflowVersionError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const found = canonicalUuid(productId) === undefined || !VERSION_NUMBER.test(query.number) ? undefined : await this.reader.findVersion(productId, Number(query.number));
    return found === undefined || found.isNone() ? Err(new WorkflowVersionNotFoundError()) : Ok(found.unwrap());
  }
}
