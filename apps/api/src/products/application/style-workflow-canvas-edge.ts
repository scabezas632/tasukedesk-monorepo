import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import { StatusNotFoundError } from '../domain/status.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import { canvasEdgeStyle } from '../domain/workflow-canvas-layout.js';
import type { WorkflowCanvasLayoutRepository } from '../domain/workflow-canvas-layout.repository.js';
import type { InvalidWorkflowDataError } from '../domain/workflow.errors.js';
import { loadStatusCatalog } from './load-status-catalog.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface StyleWorkflowCanvasEdgeCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly fromStatusId: string;
  readonly toStatusId: string;
  /** The caller's values: checked against the closed lists by the domain. */
  readonly shape: string;
  /** A pinned anchor (`side-slot`), or `null`/missing for automatic. */
  readonly fromAnchor?: string | null;
  readonly toAnchor?: string | null;
}

export type StyleWorkflowCanvasEdgeError = ProductAdministrationNotAllowedError | ProductNotFoundError | StatusNotFoundError | InvalidWorkflowDataError;

/**
 * ADR-0094 §3: the PRODUCT_ADMIN of the product (ADR-0017) sets how one arrow of the workflow canvas is drawn: its shape and the anchor of each end. The arrow is named by its
 * pair of statuses, both of the product's catalog (archived ones included, as for a node); whether the pair is a transition of some version is not asked: a style of a pair
 * that is not in the flow is kept and ignored by the canvas until the pair exists again. One arrow per call, the last write wins. Presentation only: no version, no event,
 * no audit.
 */
export class StyleWorkflowCanvasEdge {
  constructor(
    private readonly catalogs: StatusCatalogRepository,
    private readonly layouts: WorkflowCanvasLayoutRepository,
    private readonly policy: ProductConfigurationPolicy,
  ) {}

  async execute(command: StyleWorkflowCanvasEdgeCommand): Promise<Result<void, StyleWorkflowCanvasEdgeError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const [fromStatusId, toStatusId] = [canonicalUuid(command.fromStatusId), canonicalUuid(command.toStatusId)];
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const style = canvasEdgeStyle(command);
    if (style.isErr()) return style;
    const loaded = await loadStatusCatalog(this.catalogs, productId);
    if (loaded.isErr()) return loaded;
    const known = new Set(loaded.unwrap().toSnapshot().statuses.map((status) => status.id));
    if (fromStatusId === undefined || toStatusId === undefined || !known.has(fromStatusId) || !known.has(toStatusId)) return Err(new StatusNotFoundError());
    await this.layouts.styleEdge(productId, fromStatusId, toStatusId, style.unwrap());
    return Ok(undefined);
  }
}
