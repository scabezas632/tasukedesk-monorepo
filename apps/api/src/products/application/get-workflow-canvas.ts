import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import type { CanvasAnchor, CanvasEdgeShape } from '../domain/workflow-canvas-layout.js';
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

/** ADR-0094: how one arrow is drawn, named by its pair of statuses. A `null` anchor is automatic. */
export interface WorkflowCanvasEdgeView {
  readonly fromStatusId: string;
  readonly toStatusId: string;
  readonly shape: CanvasEdgeShape;
  readonly fromAnchor: CanvasAnchor | null;
  readonly toAnchor: CanvasAnchor | null;
}

/**
 * What a member of the product reads of the canvas layout (ADR-0093, ADR-0094): the stored nodes and arrow styles, in catalog order. A status without a stored node is laid
 * out by the client, and an arrow without a stored style is curved with automatic ends; a style of a pair the drawn flow does not hold is the client's to ignore.
 */
export interface WorkflowCanvasView {
  readonly productId: string;
  readonly nodes: readonly WorkflowCanvasNodeView[];
  readonly edges: readonly WorkflowCanvasEdgeView[];
}

export type GetWorkflowCanvasError = ProductAdministrationNotAllowedError | ProductNotFoundError;

/**
 * ADR-0093 §3, §6: the canvas layout of the workflow, read by whoever reads the workflow (ADR-0038: any role in the product). Policy first, stores second, so a 403 says
 * nothing about whether the product exists. Positions of statuses the catalog no longer holds are left out, and so are arrow styles with an end the catalog no longer holds.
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
    const layout = await this.layouts.findByProduct(productId);
    const nodes = [...layout.positionsOf(statusIds)].map(([statusId, { x, y }]) => ({ statusId, x, y }));
    const edges = layout.edgesAmong(statusIds).map(({ fromStatusId, toStatusId, style }) => ({ fromStatusId, toStatusId, ...style }));
    return Ok({ productId, nodes, edges });
  }
}
