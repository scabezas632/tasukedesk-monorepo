import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  assignCompanySlaPolicyRequestSchema,
  companySlaAssignmentListSchema,
  companySlaPoliciesSchema,
  createSlaPolicyRequestSchema,
  listCompanySlaAssignmentsQuerySchema,
  setDefaultSlaPolicyRequestSchema,
  slaPolicyCreatedSchema,
  slaPolicyListSchema,
  updateSlaPolicyRequestSchema,
} from '@tasuke/contracts';
import type {
  AssignCompanySlaPolicyRequest,
  CompanySlaAssignmentList,
  CompanySlaPolicies,
  CreateSlaPolicyRequest,
  ListCompanySlaAssignmentsQuery,
  SetDefaultSlaPolicyRequest,
  SlaPolicyCreated,
  SlaPolicyList,
  UpdateSlaPolicyRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AssignCompanySlaPolicy, GetCompanySlaPolicies, ListCompanySlaAssignments } from '../../application/company-sla-policies.js';
import { CreateSlaPolicy, DeleteSlaPolicy, ListSlaPolicies, SetDefaultSlaPolicy, UpdateSlaPolicy } from '../../application/sla-policies.js';
import type { SlaPolicyTargets } from '../../domain/sla-policy.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** Ids in a path: any text up to a bound. What is not an id of the product (or of the organization) is a 404, the same as an id that does not exist. */
const text = z.string().min(1).max(100);
const policyPath = z.object({ productId: text, policyId: text });
type PolicyPath = z.infer<typeof policyPath>;
const productCompanyPath = z.object({ productId: text, companyId: text });
type ProductCompanyPath = z.infer<typeof productCompanyPath>;
const companyPath = z.object({ companyId: text });
type CompanyPath = z.infer<typeof companyPath>;

const targetsOf = (body: CreateSlaPolicyRequest | UpdateSlaPolicyRequest): SlaPolicyTargets => ({ customerTargets: body.customerTargets, defaultLevelTargets: body.defaultLevelTargets, levelTargets: body.levelTargets });

/**
 * The SLA policies of a product over HTTP (ADR-0060): named sets of targets, one of them the default, and the policy each company of the organization has in the product. The
 * calendar, the ON_HOLD pause and the switch stay on `/v1/products/:productId/sla`, whose targets are the default policy's. The guard only authenticates: the use cases decide
 * (golden rule 9): the PRODUCT_ADMIN of the product writes, its members read (ADR-0038). Every change is audited with ids only.
 */
@Controller({ version: '1' })
export class SlaPoliciesController {
  constructor(
    private readonly listSlaPolicies: ListSlaPolicies,
    private readonly createSlaPolicy: CreateSlaPolicy,
    private readonly updateSlaPolicy: UpdateSlaPolicy,
    private readonly deleteSlaPolicy: DeleteSlaPolicy,
    private readonly setDefaultSlaPolicy: SetDefaultSlaPolicy,
    private readonly assignCompanySlaPolicy: AssignCompanySlaPolicy,
    private readonly listCompanySlaAssignments: ListCompanySlaAssignments,
    private readonly getCompanySlaPolicies: GetCompanySlaPolicies,
  ) {}

  /** The policies of the product in the order they were created, each with its targets, and the default one. Every agent with a role in the product (ADR-0038). */
  @Get('products/:productId/sla/policies')
  @UseGuards(AgentAuthGuard)
  @ApiOk(slaPolicyListSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async list(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<SlaPolicyList> {
    const set = orProblem(await this.listSlaPolicies.execute({ actor, productId: path.productId }));
    return { defaultPolicyId: set.defaultPolicyId, items: set.policies.map((policy) => ({ ...policy, levelTargets: [...policy.levelTargets], isDefault: policy.id === set.defaultPolicyId })) };
  }

  /** ADR-0060 §1, §8.4, §8.5: the PRODUCT_ADMIN adds a policy (not default). 409 for a name another policy has or a 21st policy; 422 for targets the SLA cannot keep. */
  @Post('products/:productId/sla/policies')
  @UseGuards(AgentAuthGuard)
  @ApiOk(slaPolicyCreatedSchema, { status: 201, description: 'The policy was created' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async create(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: createSlaPolicyRequestSchema }) body: CreateSlaPolicyRequest, @CurrentActor() actor: AgentActorRef): Promise<SlaPolicyCreated> {
    const { policyId } = orProblem(await this.createSlaPolicy.execute({ actor, productId: path.productId, name: body.name, targets: targetsOf(body) }));
    return { id: policyId };
  }

  /** ADR-0060 §4: the PRODUCT_ADMIN renames a policy and replaces its targets; running clocks keep theirs, the clocks that start after take these. */
  @Put('products/:productId/sla/policies/:policyId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The policy is as configured' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async update(@Param({ schema: policyPath }) path: PolicyPath, @Body({ schema: updateSlaPolicyRequestSchema }) body: UpdateSlaPolicyRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.updateSlaPolicy.execute({ actor, productId: path.productId, policyId: path.policyId, name: body.name, targets: targetsOf(body) }));
  }

  /** ADR-0060 §8.2, §8.3: the PRODUCT_ADMIN deletes a policy; its companies get the default one. The default policy is not deleted (409): mark another one first. */
  @Delete('products/:productId/sla/policies/:policyId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The policy is gone; its companies have the default policy' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async remove(@Param({ schema: policyPath }) path: PolicyPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteSlaPolicy.execute({ actor, productId: path.productId, policyId: path.policyId }));
  }

  /** ADR-0060 §1, §8.7: the PRODUCT_ADMIN marks the default policy, which the companies without an assignment get, for the clocks that start after. */
  @Put('products/:productId/sla/default-policy')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The policy is the default one' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async setDefault(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: setDefaultSlaPolicyRequestSchema }) body: SetDefaultSlaPolicyRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setDefaultSlaPolicy.execute({ actor, productId: path.productId, policyId: body.policyId }));
  }

  /** ADR-0060 §6: the «Empresas» tab: the companies assigned a policy of the product, newest company first, a page at a time. Every agent with a role in the product. */
  @Get('products/:productId/sla/companies')
  @UseGuards(AgentAuthGuard)
  @ApiOk(companySlaAssignmentListSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async companies(
    @Param({ schema: productPath }) path: ProductPath,
    @Query({ schema: listCompanySlaAssignmentsQuerySchema }) query: ListCompanySlaAssignmentsQuery,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<CompanySlaAssignmentList> {
    const page = orProblem(
      await this.listCompanySlaAssignments.execute({
        actor,
        productId: path.productId,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: [...page.items], nextCursor: page.nextCursor };
  }

  /** ADR-0060 §3: the PRODUCT_ADMIN assigns a company of the organization a policy of the product, or clears it with `null` (the default applies). 404 for either unknown. */
  @Put('products/:productId/sla/companies/:companyId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The company has the policy in the product' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async assign(@Param({ schema: productCompanyPath }) path: ProductCompanyPath, @Body({ schema: assignCompanySlaPolicyRequestSchema }) body: AssignCompanySlaPolicyRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.assignCompanySlaPolicy.execute({ actor, productId: path.productId, companyId: path.companyId, policyId: body.policyId }));
  }

  /** ADR-0060 §6: the page of a company: the policy it has in each product the caller holds a role in (assigned, or the default). 404 for a company that does not exist. */
  @Get('companies/:companyId/sla-policies')
  @UseGuards(AgentAuthGuard)
  @ApiOk(companySlaPoliciesSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async ofCompany(@Param({ schema: companyPath }) path: CompanyPath, @CurrentActor() actor: AgentActorRef): Promise<CompanySlaPolicies> {
    const { items } = orProblem(await this.getCompanySlaPolicies.execute({ actor, companyId: path.companyId }));
    return { items: [...items] };
  }
}
