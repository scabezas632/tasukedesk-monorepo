import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { addStatusRequestSchema, renameStatusRequestSchema, setDefaultNewStatusRequestSchema, statusCatalogSchema, statusCreatedSchema } from '@tasuke/contracts';
import type { AddStatusRequest, RenameStatusRequest, SetDefaultNewStatusRequest, StatusCatalog, StatusCreated } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AddStatus } from '../../application/add-status.js';
import { ArchiveStatus } from '../../application/archive-status.js';
import { GetStatusCatalog } from '../../application/get-status-catalog.js';
import type { StatusCatalogView } from '../../application/get-status-catalog.js';
import { RenameStatus } from '../../application/rename-status.js';
import { SetDefaultNewStatus } from '../../application/set-default-new-status.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** The ids of a product and of one of its statuses in a path: any text up to a bound, and what is not an id of a status is a 404 STATUS_NOT_FOUND, never repeated. */
const statusPath = z.object({ productId: z.string().min(1).max(100), statusId: z.string().min(1).max(100) });
type StatusPath = z.infer<typeof statusPath>;

/** The wire shape of the view. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare, so the shapes cannot drift apart unnoticed. */
const toWire = (view: StatusCatalogView): StatusCatalog => ({ ...view, statuses: view.statuses.map((status) => ({ ...status })) });

/**
 * The statuses of a product over HTTP (ADR-0002, ADR-0016, ADR-0017, ADR-0027): an adapter that translates a request into a command with an identified actor (golden rule 3)
 * and an `Err` into a problem (`orProblem`). Every route is an agent's (a Tasuke access token): the guard only authenticates and the use case decides who may (golden rule
 * 9): the PRODUCT_ADMIN of the product (the platform mark does not run a product it has no membership in). Nothing here knows a rule of the domain.
 */
@Controller({ path: 'products', version: '1' })
export class StatusesController {
  constructor(
    private readonly getStatusCatalog: GetStatusCatalog,
    private readonly addStatus: AddStatus,
    private readonly renameStatus: RenameStatus,
    private readonly archiveStatus: ArchiveStatus,
    private readonly setDefaultNewStatus: SetDefaultNewStatus,
  ) {}

  /** The statuses of the product, archived ones included, and which active NEW status takes new tickets. The PRODUCT_ADMIN of the product only: 403 to anybody else, whether the product exists or not. */
  @Get(':productId/statuses')
  @UseGuards(AgentAuthGuard)
  @ApiOk(statusCatalogSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async read(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<StatusCatalog> {
    return toWire(orProblem(await this.getStatusCatalog.execute({ actor, productId: path.productId })));
  }

  /**
   * ADR-0002, ADR-0017: a PRODUCT_ADMIN adds a status to one of the fixed categories (golden rule 5). It is active, holds no sync role and is not the default; 409
   * `STATUS_NAME_TAKEN` when an active status already has the name (compared without regard to letter case). The name is free text: it is audited nowhere.
   */
  @Post(':productId/statuses')
  @UseGuards(AgentAuthGuard)
  @ApiOk(statusCreatedSchema, { status: 201, description: 'The status was added' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async add(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: addStatusRequestSchema }) body: AddStatusRequest, @CurrentActor() actor: AgentActorRef): Promise<StatusCreated> {
    const { statusId } = orProblem(await this.addStatus.execute({ actor, productId: path.productId, name: body.name, category: body.category }));
    return { id: statusId };
  }

  /** ADR-0017: a PRODUCT_ADMIN renames a status. Only the name changes: its category and its sync role never do (golden rule 5). The same name writes nothing; 409 `STATUS_NAME_TAKEN` or `STATUS_ARCHIVED`. */
  @Put(':productId/statuses/:statusId/name')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The status has that name' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async rename(@Param({ schema: statusPath }) path: StatusPath, @Body({ schema: renameStatusRequestSchema }) body: RenameStatusRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.renameStatus.execute({ actor, productId: path.productId, statusId: path.statusId, name: body.name }));
  }

  /**
   * ADR-0002, ADR-0027: a PRODUCT_ADMIN archives a status; statuses are never deleted, and archiving is idempotent (204, nothing written). Refused with 409: `STATUS_ARCHIVE_NOT_ALLOWED`
   * for the default NEW status, one that holds a sync role and the last active status of a category; `STATUS_REFERENCED_BY_WORKFLOW` for one the current workflow version points at.
   */
  @Post(':productId/statuses/:statusId/archive')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The status is archived' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async archive(@Param({ schema: statusPath }) path: StatusPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.archiveStatus.execute({ actor, productId: path.productId, statusId: path.statusId }));
  }

  /** ADR-0018, ADR-0020: a PRODUCT_ADMIN chooses which active NEW status takes new tickets. 422 `INVALID_STATUS_DATA` for a status that is not NEW, 409 `STATUS_ARCHIVED`, 404 `STATUS_NOT_FOUND`. */
  @Put(':productId/default-new-status')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'That status takes the new tickets' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async setDefault(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: setDefaultNewStatusRequestSchema }) body: SetDefaultNewStatusRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setDefaultNewStatus.execute({ actor, productId: path.productId, statusId: body.statusId }));
  }
}
