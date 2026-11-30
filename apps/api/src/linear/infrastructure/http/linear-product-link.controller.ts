import { Body, Controller, Delete, Get, Header, Param, Put, UseGuards } from '@nestjs/common';
import { configureLinearProductLinkRequestSchema, linearCommentModeSchema, linearProductLinkStateSchema, linearProjectSchema, linearTeamSchema } from '@tasuke/contracts';
import type { ConfigureLinearProductLinkRequest, LinearProductLinkState } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConfigureLinearProductLink, GetLinearProductLink, ListLinearProductLinks, UnlinkProductFromLinear } from '../../application/linear-product-link.js';
import type { LinearProductLinkView } from '../../application/linear-product-link.js';

const productPath = z.object({ productId: z.string().min(1).max(100) });

/**
 * One linked product on the organization's «Linear» page (ADR-0124 §1): where its issues go and what a comment becomes. Only this controller answers it, so
 * it is declared here; the SDK gets it from the OpenAPI document.
 */
const linearProductLinkSummarySchema = z
  .object({ productId: z.uuid(), team: linearTeamSchema, project: linearProjectSchema.nullable(), commentMode: linearCommentModeSchema, workspaceMismatch: z.boolean() })
  .meta({ id: 'LinearProductLinkSummary' });
const linearProductLinkSummaryListSchema = z.object({ items: z.array(linearProductLinkSummarySchema) }).meta({ id: 'LinearProductLinkSummaryList' });
type LinearProductLinkSummaryList = z.infer<typeof linearProductLinkSummaryListSchema>;

const stateOf = (view: LinearProductLinkView | null): LinearProductLinkState => {
  if (view === null) return { linked: false, link: null };
  const { settings } = view;
  return {
    linked: true,
    link: {
      workspaceId: settings.workspaceId,
      workspaceMismatch: view.workspaceMismatch,
      team: { ...settings.team },
      project: settings.project === null ? null : { ...settings.project },
      commentMode: settings.commentMode,
      content: { ...settings.content },
      statusesFromLinear: settings.statusesFromLinear.map((row) => ({ ...row })),
      statusesToLinear: settings.statusesToLinear.map((row) => ({ ...row })),
      linkedAt: view.linkedAt.toISOString(),
      linkedBy: view.linkedBy,
      updatedAt: view.updatedAt.toISOString(),
      updatedBy: view.updatedBy,
    },
  };
};

/**
 * A product's link to the organization's Linear workspace (ADR-0124 §1, §3, §4, §6): read, set and removed by the product's PRODUCT_ADMIN (the use cases
 * decide, golden rule 9). 422 `LINEAR_PRODUCT_LINK_INVALID` for a team, project, state or status that is not the workspace's or the product's; 409
 * `LINEAR_NOT_CONNECTED` / `LINEAR_CONNECTION_REVOKED` without a working connection; 503 `LINEAR_UNAVAILABLE` while Linear cannot be asked.
 */
@Controller({ path: 'products/:productId/linear', version: '1' })
@UseGuards(AgentAuthGuard)
export class LinearProductLinkController {
  constructor(
    private readonly getLink: GetLinearProductLink,
    private readonly configureLink: ConfigureLinearProductLink,
    private readonly unlinkProduct: UnlinkProductFromLinear,
  ) {}

  /** The product's link, or `linked: false`. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearProductLinkStateSchema, { description: 'The Linear link of the product' })
  @ApiProblems(401, 403, 404, 500)
  async link(@Param({ schema: productPath }) path: z.infer<typeof productPath>, @CurrentActor() actor: AgentActorRef): Promise<LinearProductLinkState> {
    return stateOf(orProblem(await this.getLink.execute({ actor, productId: path.productId })).link);
  }

  /** Links the product to a team of the workspace, or changes its link, checked against Linear and the product's statuses. The same settings write nothing. */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearProductLinkStateSchema, { description: 'The Linear link of the product from now on' })
  @ApiProblems(401, 403, 404, 409, 422, 500, 502, 503)
  async configure(@Param({ schema: productPath }) path: z.infer<typeof productPath>, @Body({ schema: configureLinearProductLinkRequestSchema }) body: ConfigureLinearProductLinkRequest, @CurrentActor() actor: AgentActorRef): Promise<LinearProductLinkState> {
    return stateOf(orProblem(await this.configureLink.execute({ actor, productId: path.productId, ...body })));
  }

  /** Unlinks the product: its new tickets create no issue. Idempotent. */
  @Delete()
  @ApiNoContent({ description: 'The product has no Linear link' })
  @ApiProblems(401, 403, 409, 500)
  async unlink(@Param({ schema: productPath }) path: z.infer<typeof productPath>, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.unlinkProduct.execute({ actor, productId: path.productId }));
  }
}

/** The organization's linked products (ADR-0124 §1), for its administrator's «Linear» page: 403 `INSUFFICIENT_ROLE` for anyone else. Read only. */
@Controller({ path: 'integrations/linear/product-links', version: '1' })
@UseGuards(AgentAuthGuard)
export class LinearProductLinksController {
  constructor(private readonly listLinks: ListLinearProductLinks) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearProductLinkSummaryListSchema, { description: "The organization's linked products" })
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<LinearProductLinkSummaryList> {
    const { items } = orProblem(await this.listLinks.execute({ actor }));
    return { items: items.map((item) => ({ productId: item.productId, team: { ...item.team }, project: item.project === null ? null : { ...item.project }, commentMode: item.commentMode, workspaceMismatch: item.workspaceMismatch })) };
  }
}
