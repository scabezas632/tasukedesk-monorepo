import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import { StatusNotFoundError } from '../domain/status.errors.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import { canvasPosition } from '../domain/workflow-canvas-layout.js';
import type { WorkflowCanvasLayoutRepository } from '../domain/workflow-canvas-layout.repository.js';
import type { InvalidWorkflowDataError } from '../domain/workflow.errors.js';
import { loadStatusCatalog } from './load-status-catalog.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface MoveWorkflowCanvasNodeCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly statusId: string;
  readonly x: number;
  readonly y: number;
}

export type MoveWorkflowCanvasNodeError = ProductAdministrationNotAllowedError | ProductNotFoundError | StatusNotFoundError | InvalidWorkflowDataError;

/**
 * ADR-0093 §3, §6: the PRODUCT_ADMIN of the product (ADR-0017) places one node of the workflow canvas. Only a status of the product's catalog (archived ones included: the
 * canvas still draws them while an edge leaves them) and finite coordinates within the bound. One node per call, so two admins moving different nodes never overwrite each
 * other; the last write of a node wins. Presentation only: no version, no event, no audit.
 */
export class MoveWorkflowCanvasNode {
  constructor(
    private readonly catalogs: StatusCatalogRepository,
    private readonly layouts: WorkflowCanvasLayoutRepository,
    private readonly policy: ProductConfigurationPolicy,
  ) {}

  async execute(command: MoveWorkflowCanvasNodeCommand): Promise<Result<void, MoveWorkflowCanvasNodeError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const statusId = canonicalUuid(command.statusId);
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const position = canvasPosition(command.x, command.y);
    if (position.isErr()) return position;
    const loaded = await loadStatusCatalog(this.catalogs, productId);
    if (loaded.isErr()) return loaded;
    if (statusId === undefined || !loaded.unwrap().toSnapshot().statuses.some((status) => status.id === statusId)) return Err(new StatusNotFoundError());
    await this.layouts.placeNode(productId, statusId, position.unwrap());
    return Ok(undefined);
  }
}
