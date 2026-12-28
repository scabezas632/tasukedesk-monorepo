import { applyDecorators, Body, Controller, Get, Header, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import {
  academyPortalSchema,
  changeAcademyPortalRequestSchema,
  changeGroupAcademyPortalRequestSchema,
  previewAcademyPortalRequestSchema,
  previewGroupAcademyPortalRequestSchema,
} from '@tasuke/contracts';
import type { AcademyPortal, ChangeAcademyPortalRequest, ChangeGroupAcademyPortalRequest, PreviewAcademyPortalRequest, PreviewGroupAcademyPortalRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { PublicPageHeaders } from '../../../shared/infrastructure/http/public-page-headers.js';
import { ChangeAcademyPortal, GetAcademyPortal } from '../../application/academy-portal.js';
import { PreviewAcademyPortal } from '../../application/show-academy-portal.js';
import type { AcademyPortalChanges, AcademyPortalOwner, PortalText } from '../../domain/academy-portal.js';
import { renderAcademyPortal } from './academy-portal-page.js';

const productPath = z.object({ productId: z.string().min(1).max(100) });
type ProductPath = z.infer<typeof productPath>;
const groupPath = z.object({ groupId: z.string().min(1).max(100) });
type GroupPath = z.infer<typeof groupPath>;

/** The HTML of the page, for who writes it. */
const PreviewedPage = (): MethodDecorator =>
  applyDecorators(
    HttpCode(200),
    Header('Content-Type', 'text/html; charset=utf-8'),
    PublicPageHeaders(),
    ApiResponse({ status: 200, description: 'The page, HTML', content: { 'text/html': { schema: { type: 'string' } } } }),
    ApiProblems(400, 401, 403, 404, 422, 500),
  );

const textOf = ({ es, en }: PortalText) => ({ es, en });

/** «Portal de la academia» over HTTP (ADR-0176 §1-§3), of a product or of a group. Agents only: never a customer token nor a product API key. */
@Controller({ path: 'knowledge', version: '1' })
export class AcademyPortalsController {
  constructor(
    private readonly read: GetAcademyPortal,
    private readonly configure: ChangeAcademyPortal,
    private readonly shown: PreviewAcademyPortal,
  ) {}

  /** That of a product, for who administers it: what they decided, where it can be and what it needs to be on. Off and blank until somebody sets it up. */
  @Get('products/:productId/portal')
  @UseGuards(AgentAuthGuard)
  @ApiOk(academyPortalSchema)
  @ApiProblems(401, 403, 404, 500)
  ofProduct(@Param({ schema: productPath }) { productId }: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<AcademyPortal> {
    return this.view(actor, { productId });
  }

  /**
   * Only what is sent changes. It is turned on once it has a domain of the installation, the name of the account, the address that signs it in and an identity of its customers: a 422
   * `ACADEMY_PORTAL_NOT_READY` says in `missing` what is left, and a 409 `ACADEMY_PORTAL_DOMAIN_TAKEN` that another portal is on in that domain.
   */
  @Patch('products/:productId/portal')
  @HttpCode(204)
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'What was sent is in force' })
  @ApiProblems(400, 401, 403, 404, 409, 422, 500)
  changeOfProduct(@Param({ schema: productPath }) { productId }: ProductPath, @Body({ schema: changeAcademyPortalRequestSchema }) body: ChangeAcademyPortalRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    return this.change(actor, { productId }, body);
  }

  /** What a customer would see before entering with what is being written, on or not. It keeps nothing, and refuses what could not be kept. */
  @Post('products/:productId/portal/preview')
  @UseGuards(AgentAuthGuard)
  @PreviewedPage()
  previewOfProduct(@Param({ schema: productPath }) { productId }: ProductPath, @Body({ schema: previewAcademyPortalRequestSchema }) body: PreviewAcademyPortalRequest, @CurrentActor() actor: AgentActorRef): Promise<string> {
    return this.preview(actor, { productId }, body);
  }

  /** That of a group, which gathers the academies of its products, for the administrator of the organization. */
  @Get('product-groups/:groupId/portal')
  @UseGuards(AgentAuthGuard)
  @ApiOk(academyPortalSchema)
  @ApiProblems(401, 403, 404, 500)
  ofGroup(@Param({ schema: groupPath }) { groupId }: GroupPath, @CurrentActor() actor: AgentActorRef): Promise<AcademyPortal> {
    return this.view(actor, { groupId });
  }

  /** As that of a product, with its name besides. */
  @Patch('product-groups/:groupId/portal')
  @HttpCode(204)
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'What was sent is in force' })
  @ApiProblems(400, 401, 403, 404, 409, 422, 500)
  changeOfGroup(@Param({ schema: groupPath }) { groupId }: GroupPath, @Body({ schema: changeGroupAcademyPortalRequestSchema }) body: ChangeGroupAcademyPortalRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    return this.change(actor, { groupId }, body);
  }

  /** As that of a product, with its name besides. */
  @Post('product-groups/:groupId/portal/preview')
  @UseGuards(AgentAuthGuard)
  @PreviewedPage()
  previewOfGroup(@Param({ schema: groupPath }) { groupId }: GroupPath, @Body({ schema: previewGroupAcademyPortalRequestSchema }) body: PreviewGroupAcademyPortalRequest, @CurrentActor() actor: AgentActorRef): Promise<string> {
    return this.preview(actor, { groupId }, body);
  }

  private async preview(actor: AgentActorRef, owner: AcademyPortalOwner, { locale, ...changes }: PreviewGroupAcademyPortalRequest): Promise<string> {
    return renderAcademyPortal(orProblem(await this.shown.execute({ actor, owner, locale, changes })), { signedIn: false, refused: false, articleId: undefined });
  }

  private async view(actor: AgentActorRef, owner: AcademyPortalOwner): Promise<AcademyPortal> {
    const { welcome, links, domains, ...values } = orProblem(await this.read.execute({ actor, owner }));
    return { ...values, welcome: { title: textOf(welcome.title), text: textOf(welcome.text) }, links: links.map(({ label, url }) => ({ label: textOf(label), url })), domains: domains.map((domain) => ({ ...domain })) };
  }

  private async change(actor: AgentActorRef, owner: AcademyPortalOwner, changes: AcademyPortalChanges): Promise<void> {
    orProblem(await this.configure.execute({ actor, owner, changes }));
  }
}
