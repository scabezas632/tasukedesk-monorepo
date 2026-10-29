import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { moveWorkflowCanvasNodeRequestSchema, workflowCanvasSchema } from '@tasuke/contracts';
import type { MoveWorkflowCanvasNodeRequest, WorkflowCanvas } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetWorkflowCanvas } from '../../application/get-workflow-canvas.js';
import type { WorkflowCanvasView } from '../../application/get-workflow-canvas.js';
import { MoveWorkflowCanvasNode } from '../../application/move-workflow-canvas-node.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** The ids of a product and of one of its statuses in a path: any text up to a bound; what is not an id of a status of the product is a 404 STATUS_NOT_FOUND, never repeated. */
const nodePath = z.object({ productId: z.string().min(1).max(100), statusId: z.string().min(1).max(100) });
type NodePath = z.infer<typeof nodePath>;

const toWire = (view: WorkflowCanvasView): WorkflowCanvas => ({ productId: view.productId, nodes: view.nodes.map((node) => ({ ...node })) });

/**
 * The canvas layout of the workflow of a product over HTTP (ADR-0093): where each status sits on the canvas, shared by the admins and separate from the workflow versions.
 * An adapter: the guard only authenticates and the use case decides who may (golden rule 9): any member of the product reads (ADR-0038), its PRODUCT_ADMIN moves a node
 * (ADR-0017). Presentation only: nothing that runs tickets reads it.
 */
@Controller({ path: 'products', version: '1' })
export class WorkflowCanvasController {
  constructor(
    private readonly getWorkflowCanvas: GetWorkflowCanvas,
    private readonly moveWorkflowCanvasNode: MoveWorkflowCanvasNode,
  ) {}

  /** The stored nodes of the canvas (statuses nobody placed are left for the client to lay out). Any member of the product: 403 to anybody else, whether the product exists or not. */
  @Get(':productId/workflow-canvas')
  @UseGuards(AgentAuthGuard)
  @ApiOk(workflowCanvasSchema)
  @ApiProblems(401, 403, 404, 500)
  async read(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<WorkflowCanvas> {
    return toWire(orProblem(await this.getWorkflowCanvas.execute({ actor, productId: path.productId })));
  }

  /**
   * ADR-0093 §6: the PRODUCT_ADMIN of the product places one node; the other nodes stay where they are and the last write of a node wins. 404 `STATUS_NOT_FOUND` for a status
   * that is not in the product's catalog; 422 `INVALID_WORKFLOW_DATA` (field `position`) for a coordinate outside the bounded range.
   */
  @Put(':productId/workflow-canvas/nodes/:statusId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The node sits at that position' })
  @ApiProblems(401, 403, 404, 422, 500)
  async move(@Param({ schema: nodePath }) path: NodePath, @Body({ schema: moveWorkflowCanvasNodeRequestSchema }) body: MoveWorkflowCanvasNodeRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.moveWorkflowCanvasNode.execute({ actor, productId: path.productId, statusId: path.statusId, x: body.x, y: body.y }));
  }
}
