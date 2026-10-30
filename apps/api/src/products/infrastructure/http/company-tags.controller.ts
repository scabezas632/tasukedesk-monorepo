import { Body, Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common';
import { companyTagAssignmentListSchema, companyTagsByProductSchema, companyTagsSchema, listCompanyTagAssignmentsQuerySchema, setCompanyTagsRequestSchema } from '@tasuke/contracts';
import type { CompanyTagAssignmentList, CompanyTags, CompanyTagsByProduct, ListCompanyTagAssignmentsQuery, SetCompanyTagsRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetCompanyTags, ListCompanyTagAssignments, SetCompanyTags } from '../../application/company-tags.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** Ids in a path: any text up to a bound. What is not an id of the product (or of the organization) is a 404, the same as an id that does not exist. */
const text = z.string().min(1).max(100);
const productCompanyPath = z.object({ productId: text, companyId: text });
type ProductCompanyPath = z.infer<typeof productCompanyPath>;
const companyPath = z.object({ companyId: text });
type CompanyPath = z.infer<typeof companyPath>;

/**
 * The tags of a company of the organization, per company and product (ADR-0091 §3, §8), over HTTP: an adapter that translates a request into a command with an identified
 * actor (golden rule 3) and an `Err` into a problem. The guard only authenticates; the use cases decide (golden rule 9): the PRODUCT_ADMIN of the product writes, its members
 * read. Tags are internal: no customer route exposes them (ADR-0091 §6). Every change is audited with ids only (§7), never in a ticket's history.
 */
@Controller({ version: '1' })
export class CompanyTagsController {
  constructor(
    private readonly setCompanyTags: SetCompanyTags,
    private readonly listCompanyTagAssignments: ListCompanyTagAssignments,
    private readonly getCompanyTags: GetCompanyTags,
  ) {}

  /**
   * The PRODUCT_ADMIN sets the WHOLE set of tags the company has in the product (an empty list clears it) and gets it back. A tag the company does not have yet must be an
   * active tag of the product (422 `COMPANY_TAG_NOT_AVAILABLE`); one it already has may stay though archived. 404 for a company or a product that does not exist.
   */
  @Put('products/:productId/company-tags/:companyId')
  @UseGuards(AgentAuthGuard)
  @ApiOk(companyTagsSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async set(@Param({ schema: productCompanyPath }) path: ProductCompanyPath, @Body({ schema: setCompanyTagsRequestSchema }) body: SetCompanyTagsRequest, @CurrentActor() actor: AgentActorRef): Promise<CompanyTags> {
    const { tagIds } = orProblem(await this.setCompanyTags.execute({ actor, productId: path.productId, companyId: path.companyId, tagIds: body.tagIds }));
    return { tagIds: [...tagIds] };
  }

  /** The companies with at least one tag in the product, newest company first, a page at a time. Every member of the product: 403 to anybody else. */
  @Get('products/:productId/company-tags')
  @UseGuards(AgentAuthGuard)
  @ApiOk(companyTagAssignmentListSchema)
  @ApiProblems(401, 403, 422, 500)
  async companies(
    @Param({ schema: productPath }) path: ProductPath,
    @Query({ schema: listCompanyTagAssignmentsQuerySchema }) query: ListCompanyTagAssignmentsQuery,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<CompanyTagAssignmentList> {
    const page = orProblem(
      await this.listCompanyTagAssignments.execute({
        actor,
        productId: path.productId,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map((row) => ({ ...row, tagIds: [...row.tagIds] })), nextCursor: page.nextCursor };
  }

  /** The page of a company: its tags in each product the caller holds a role in, empty where it has none. 404 for a company that does not exist. */
  @Get('companies/:companyId/tags')
  @UseGuards(AgentAuthGuard)
  @ApiOk(companyTagsByProductSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async ofCompany(@Param({ schema: companyPath }) path: CompanyPath, @CurrentActor() actor: AgentActorRef): Promise<CompanyTagsByProduct> {
    const { items } = orProblem(await this.getCompanyTags.execute({ actor, companyId: path.companyId }));
    return { items: items.map((row) => ({ ...row, tagIds: [...row.tagIds] })) };
  }
}
