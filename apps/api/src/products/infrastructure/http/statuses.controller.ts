import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { addStatusRequestSchema, statusCatalogSchema, statusCreatedSchema } from '@tasuke/contracts';
import type { AddStatusRequest, StatusCatalog, StatusCreated } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AddStatus } from '../../application/add-status.js';
import { GetStatusCatalog } from '../../application/get-status-catalog.js';
import type { StatusCatalogView } from '../../application/get-status-catalog.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** The wire shape of the view. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare, so the shapes cannot drift apart unnoticed. */
const toWire = (view: StatusCatalogView): StatusCatalog => ({ ...view, statuses: view.statuses.map((status) => ({ ...status })) });

/**
 * The statuses of a product over HTTP (ADR-0002, ADR-0016, ADR-0017, ADR-0027): an adapter that translates a request into a command with an identified actor (golden rule 3)
 * and an `Err` into a problem (`orProblem`). Every route is an agent's (a Tasuke access token): the guard only authenticates and the use case decides who may (golden rule
 * 9): the PRODUCT_ADMIN of the product (the platform mark does not run a product it has no membership in). Nothing here knows a rule of the domain.
 */
@Controller({ path: 'products/:productId/statuses', version: '1' })
export class StatusesController {
  constructor(
    private readonly getStatusCatalog: GetStatusCatalog,
    private readonly addStatus: AddStatus,
  ) {}

  /** The statuses of the product, archived ones included, and which active NEW status takes new tickets. The PRODUCT_ADMIN of the product only: 403 to anybody else, whether the product exists or not. */
  @Get()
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
  @Post()
  @UseGuards(AgentAuthGuard)
  @ApiOk(statusCreatedSchema, { status: 201, description: 'The status was added' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async add(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: addStatusRequestSchema }) body: AddStatusRequest, @CurrentActor() actor: AgentActorRef): Promise<StatusCreated> {
    const { statusId } = orProblem(await this.addStatus.execute({ actor, productId: path.productId, name: body.name, category: body.category }));
    return { id: statusId };
  }
}
