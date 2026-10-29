import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import type { WorkflowCanvasLayoutRepository } from '../domain/workflow-canvas-layout.repository.js';
import { loadStatusCatalog } from './load-status-catalog.js';
import type { ProductMemberReadPolicy } from './product-member-read.policy.js';

export interface GetWorkflowCanvasQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
}

/** One stored node of the canvas: where the node of that status sits. */
export interface WorkflowCanvasNodeView {
  readonly statusId: string;
  readonly x: number;
  readonly y: number;
}

/** What a member of the product reads of the canvas layout (ADR-0093): the stored nodes, in catalog order. A status without a stored node is laid out by the client. */
export interface WorkflowCanvasView {
  readonly productId: string;
  readonly nodes: readonly WorkflowCanvasNodeView[];
}

export type GetWorkflowCanvasError = ProductAdministrationNotAllowedError | ProductNotFoundError;

/**
 * ADR-0093 §3, §6: the canvas layout of the workflow, read by whoever reads the workflow (ADR-0038: any role in the product). Policy first, stores second, so a 403 says
 * nothing about whether the product exists. Positions of statuses the catalog no longer holds are left out.
 */
export class GetWorkflowCanvas {
  constructor(
    private readonly catalogs: StatusCatalogRepository,
    private readonly layouts: WorkflowCanvasLayoutRepository,
    private readonly policy: ProductMemberReadPolicy,
  ) {}

  async execute(query: GetWorkflowCanvasQuery): Promise<Result<WorkflowCanvasView, GetWorkflowCanvasError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const loaded = await loadStatusCatalog(this.catalogs, productId);
    if (loaded.isErr()) return loaded;
    const statusIds = loaded.unwrap().toSnapshot().statuses.map((status) => status.id);
    const positions = (await this.layouts.findByProduct(productId)).positionsOf(statusIds);
    return Ok({ productId, nodes: [...positions].map(([statusId, { x, y }]) => ({ statusId, x, y })) });
  }
}
