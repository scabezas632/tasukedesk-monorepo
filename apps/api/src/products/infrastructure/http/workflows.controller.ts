import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { checkWorkflowAutomationsRequestSchema, listWorkflowVersionsQuerySchema, publishWorkflowVersionRequestSchema, workflowAutomationCheckSchema, workflowVersionListSchema, workflowVersionPublishedSchema, workflowVersionSchema } from '@tasuke/contracts';
import type { CheckWorkflowAutomationsRequest, ListWorkflowVersionsQuery, PublishWorkflowVersionRequest, WorkflowAutomationCheck, WorkflowVersion, WorkflowVersionList, WorkflowVersionPublished } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CheckWorkflowAutomations } from '../../application/check-workflow-automations.js';
import { GetWorkflowVersion } from '../../application/get-workflow-version.js';
import { ListWorkflowVersions } from '../../application/list-workflow-versions.js';
import { PublishWorkflowVersion } from '../../application/publish-workflow-version.js';
import type { WorkflowVersionRow, WorkflowVersionSummary } from '../../application/ports/workflow.reader.js';
import type { TransitionInput } from '../../domain/workflow.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** The ids of a product and the number of one of its versions in a path: any text up to a bound; what is not the number of a version is a 404 WORKFLOW_VERSION_NOT_FOUND, never repeated. */
const versionPath = z.object({ productId: z.string().min(1).max(100), number: z.string().min(1).max(100) });
type VersionPath = z.infer<typeof versionPath>;

/** The wire shape of a row. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare, so the shapes cannot drift apart unnoticed. */
const summaryToWire = (row: WorkflowVersionSummary) => ({ ...row, publishedAt: row.publishedAt.toISOString() });
const versionToWire = (row: WorkflowVersionRow): WorkflowVersion => ({
  ...row,
  publishedAt: row.publishedAt.toISOString(),
  transitions: row.transitions.map((t) => ({ ...t, conditions: { ...t.conditions, teamIds: [...t.conditions.teamIds] }, validators: [...t.validators] })) as WorkflowVersion['transitions'],
});

/** The command shape of an edge of the request: the keys the caller left out stay out (the domain tells "no condition" from "a condition that is undefined"). */
const toTransition = (edge: PublishWorkflowVersionRequest['transitions'][number]): TransitionInput => {
  const { conditions } = edge;
  return {
    fromStatusId: edge.fromStatusId,
    toStatusId: edge.toStatusId,
    ...(conditions === undefined
      ? {}
      : {
          conditions: {
            ...(conditions.minimumRole === undefined ? {} : { minimumRole: conditions.minimumRole }),
            ...(conditions.assigneeOnly === undefined ? {} : { assigneeOnly: conditions.assigneeOnly }),
            ...(conditions.teamIds === undefined ? {} : { teamIds: conditions.teamIds }),
          },
        }),
    ...(edge.validators === undefined ? {} : { validators: edge.validators }),
  };
};

/**
 * The versions of the flow of a product over HTTP (ADR-0002, ADR-0016, ADR-0017, ADR-0027): an adapter that translates a request into a command with an identified actor
 * (golden rule 3) and an `Err` into a problem (`orProblem`). Every route is an agent's (a Tasuke access token): the guard only authenticates and the use case decides who may
 * (golden rule 9): the PRODUCT_ADMIN of the product (the platform mark does not run a product it has no membership in). Nothing here knows a rule of the domain.
 */
@Controller({ path: 'products', version: '1' })
export class WorkflowsController {
  constructor(
    private readonly listWorkflowVersions: ListWorkflowVersions,
    private readonly getWorkflowVersion: GetWorkflowVersion,
    private readonly publishWorkflowVersion: PublishWorkflowVersion,
    private readonly checkWorkflowAutomations: CheckWorkflowAutomations,
  ) {}

  /** The versions of the flow, newest first, a page at a time, each with how many edges it has. The PRODUCT_ADMIN of the product only: 403 to anybody else, whether the product exists or not. */
  @Get(':productId/workflow-versions')
  @UseGuards(AgentAuthGuard)
  @ApiOk(workflowVersionListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Param({ schema: productPath }) path: ProductPath, @Query({ schema: listWorkflowVersionsQuerySchema }) query: ListWorkflowVersionsQuery, @CurrentActor() actor: AgentActorRef): Promise<WorkflowVersionList> {
    const page = orProblem(
      await this.listWorkflowVersions.execute({
        actor,
        productId: path.productId,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map(summaryToWire), nextCursor: page.nextCursor };
  }

  /** One version in full, by its number (what a ticket stores in `workflowVersion`). The PRODUCT_ADMIN of the product only; what is not the number of a published version is a 404. */
  @Get(':productId/workflow-versions/:number')
  @UseGuards(AgentAuthGuard)
  @ApiOk(workflowVersionSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async read(@Param({ schema: versionPath }) path: VersionPath, @CurrentActor() actor: AgentActorRef): Promise<WorkflowVersion> {
    return versionToWire(orProblem(await this.getWorkflowVersion.execute({ actor, productId: path.productId, number: path.number })));
  }

  /**
   * ADR-0017, ADR-0020, ADR-0027: a PRODUCT_ADMIN publishes the NEXT version of the flow: the complete graph and the version it edited. 409 `CONCURRENT_MODIFICATION` when that is
   * no longer the current version (another admin got there first). 422 when the graph breaks a rule: an edge at a status that is archived or not the product's
   * (`TRANSITION_STATUS_NOT_AVAILABLE`), a way into SOLVED without the open-escalations validator (`SOLVED_TRANSITION_REQUIRES_VALIDATOR`, golden rule 6), no edge through the
   * status that holds the REOPEN role (`REOPEN_STATUS_NOT_REFERENCED`, ADR-0035), or a malformed graph or teams of another product (`INVALID_WORKFLOW_DATA`). Earlier versions are
   * never touched: tickets keep the one they were created with.
   */
  @Post(':productId/workflow-versions')
  @UseGuards(AgentAuthGuard)
  @ApiOk(workflowVersionPublishedSchema, { status: 201, description: 'The version was published' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async publish(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: publishWorkflowVersionRequestSchema }) body: PublishWorkflowVersionRequest, @CurrentActor() actor: AgentActorRef): Promise<WorkflowVersionPublished> {
    return orProblem(await this.publishWorkflowVersion.execute({ actor, productId: path.productId, basedOnVersion: body.basedOnVersion, transitions: body.transitions.map(toTransition) }));
  }

  /**
   * ADR-0144 §5: the enabled automation rules that change the status today and would stop doing so, from some status, with this draft of the flow. It publishes
   * nothing, and publishing never asks it. The PRODUCT_ADMIN of the product. A draft that could not be published is a 422 with the code publishing it would answer.
   */
  @Post(':productId/workflow-versions/automation-check')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(workflowAutomationCheckSchema, { description: 'The rules the draft would stop' })
  @ApiProblems(401, 403, 404, 422, 500)
  async checkAutomations(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: checkWorkflowAutomationsRequestSchema }) body: CheckWorkflowAutomationsRequest, @CurrentActor() actor: AgentActorRef): Promise<WorkflowAutomationCheck> {
    const stopped = orProblem(await this.checkWorkflowAutomations.execute({ actor, productId: path.productId, transitions: body.transitions.map(toTransition) }));
    return { items: stopped.map((rule) => ({ ...rule, statusIds: [...rule.statusIds] })) };
  }
}
