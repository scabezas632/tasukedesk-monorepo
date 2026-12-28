import { Body, Controller, Get, HttpCode, Param, Patch, UseGuards } from '@nestjs/common';
import { academyPortalSchema, changeAcademyPortalRequestSchema, changeGroupAcademyPortalRequestSchema } from '@tasuke/contracts';
import type { AcademyPortal, ChangeAcademyPortalRequest, ChangeGroupAcademyPortalRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ChangeAcademyPortal, GetAcademyPortal } from '../../application/academy-portal.js';
import type { AcademyPortalChanges, AcademyPortalOwner, PortalText } from '../../domain/academy-portal.js';

const productPath = z.object({ productId: z.string().min(1).max(100) });
type ProductPath = z.infer<typeof productPath>;
const groupPath = z.object({ groupId: z.string().min(1).max(100) });
type GroupPath = z.infer<typeof groupPath>;

const textOf = ({ es, en }: PortalText) => ({ es, en });

/** «Portal de la academia» over HTTP (ADR-0176 §1-§3), of a product or of a group. Agents only: never a customer token nor a product API key. */
@Controller({ path: 'knowledge', version: '1' })
export class AcademyPortalsController {
  constructor(
    private readonly read: GetAcademyPortal,
    private readonly configure: ChangeAcademyPortal,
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

  private async view(actor: AgentActorRef, owner: AcademyPortalOwner): Promise<AcademyPortal> {
    const { welcome, links, domains, ...values } = orProblem(await this.read.execute({ actor, owner }));
    return { ...values, welcome: { title: textOf(welcome.title), text: textOf(welcome.text) }, links: links.map(({ label, url }) => ({ label: textOf(label), url })), domains: domains.map((domain) => ({ ...domain })) };
  }

  private async change(actor: AgentActorRef, owner: AcademyPortalOwner, changes: AcademyPortalChanges): Promise<void> {
    orProblem(await this.configure.execute({ actor, owner, changes }));
  }
}
