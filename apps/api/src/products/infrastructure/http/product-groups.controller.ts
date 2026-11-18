import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import {
  addProductGroupAliasRequestSchema,
  addProductGroupMemberRequestSchema,
  configureCustomerIdentityRequestSchema,
  createProductGroupRequestSchema,
  productGroupAliasCreatedSchema,
  productGroupCreatedSchema,
  productGroupListSchema,
  productGroupSchema,
  productGroupTopicsSchema,
  productGroupWidgetAppearanceSchema,
  renameProductGroupAliasRequestSchema,
  renameProductGroupRequestSchema,
  reorderProductGroupAliasesRequestSchema,
  validationProblemDetailsSchema,
  widgetAppearanceContrastProblemSchema,
  widgetAppearanceOptionsSchema,
} from '@tasuke/contracts';
import type {
  AddProductGroupAliasRequest,
  AddProductGroupMemberRequest,
  ConfigureCustomerIdentityRequest,
  CreateProductGroupRequest,
  ProductGroup,
  ProductGroupAliasCreated,
  ProductGroupCreated,
  ProductGroupList,
  ProductGroupTopics,
  ProductGroupWidgetAppearance,
  RenameProductGroupAliasRequest,
  RenameProductGroupRequest,
  ReorderProductGroupAliasesRequest,
  WidgetAppearanceOptions,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import {
  ConfigureProductGroupCustomerIdentity,
  CreateProductGroup,
  DeleteProductGroup,
  GetProductGroup,
  ListProductGroups,
  RenameProductGroup,
} from '../../application/product-group-administration.js';
import type { ProductGroupView } from '../../application/product-group-administration.js';
import { AddProductGroupMember, RemoveProductGroupMember } from '../../application/product-group-members.js';
import { GetProductGroupTopics } from '../../application/product-group-topics.js';
import { AddGroupAlias, RemoveGroupAlias, RenameGroupAlias, ReorderGroupAliases } from '../../application/product-group-aliases.js';
import { ConfigureProductGroupWidgetAppearance, GetProductGroupWidgetAppearance } from '../../application/product-group-widget-appearance.js';
import type { ProductGroupWidgetAppearanceView } from '../../application/product-group-widget-appearance.js';
import { identityRowOf } from '../persistence/mongo-product.reader.js';

/**
 * The ids of a path. Any text up to a bound: what is not an id of the organization is "not found" (404), the same as an id that does not exist. A value past the
 * bound is 422 `VALIDATION_FAILED`, so every route that takes one declares the 422.
 */
const bounded = z.string().min(1).max(100);
export const groupPath = z.object({ groupId: bounded });
export type GroupPath = z.infer<typeof groupPath>;
const memberPath = z.object({ groupId: bounded, productId: bounded });
type MemberPath = z.infer<typeof memberPath>;
const aliasPath = z.object({ groupId: bounded, aliasId: bounded });
type AliasPath = z.infer<typeof aliasPath>;

/** How a group verifies its customers, as a product's row (the host of the key set, never its URL; the key ids, never their material). */
const identityToWire = (identity: NonNullable<ProductGroupView['customerIdentity']>): NonNullable<ProductGroup['customerIdentity']> => {
  const row = identityRowOf(identity);
  return { ...row, publicKeyIds: [...row.publicKeyIds], algorithms: [...row.algorithms], allowedOrigins: [...row.allowedOrigins] };
};

/** A group on the wire. The response schema is an allowlist. */
const toWire = (view: ProductGroupView): ProductGroup => ({
  id: view.id,
  name: view.name,
  memberIds: [...view.memberIds],
  customerIdentity: view.customerIdentity === null ? null : identityToWire(view.customerIdentity),
  aliases: view.aliases.map((alias) => ({ id: alias.id, productId: alias.productId, topicId: alias.topicId, label: alias.label, available: alias.available })),
  createdAt: view.createdAt.toISOString(),
  updatedAt: view.updatedAt.toISOString(),
});

/** The widget appearance on the wire (ADR-0107): plain JSON values, deep-copied. The response schema is an allowlist. */
const widgetAppearanceToWire = (view: ProductGroupWidgetAppearanceView): ProductGroupWidgetAppearance => JSON.parse(JSON.stringify(view)) as ProductGroupWidgetAppearance;

/**
 * The product groups over HTTP (ADR-0116 §1, §4-§6, §10): «Productos › Grupos» of the panel. An adapter that translates a request into a command with an identified actor
 * (golden rule 3) and an `Err` into a problem (`orProblem`). Every route is an agent's; the guard only authenticates and the use cases admit the TENANT_ADMIN only
 * (403 `PRODUCT_ADMINISTRATION_NOT_ALLOWED` to anybody else, a PRODUCT_ADMIN included, before it is known whether the group exists). A change that removes aliases answers
 * 204: their ids are for the rules that name them (ADR-0116 §14), inside the API, and the panel reads the group again.
 */
@Controller({ path: 'product-groups', version: '1' })
export class ProductGroupsController {
  constructor(
    private readonly listGroups: ListProductGroups,
    private readonly createGroup: CreateProductGroup,
    private readonly getGroup: GetProductGroup,
    private readonly renameGroup: RenameProductGroup,
    private readonly deleteGroup: DeleteProductGroup,
    private readonly configureIdentity: ConfigureProductGroupCustomerIdentity,
    private readonly addMember: AddProductGroupMember,
    private readonly removeMember: RemoveProductGroupMember,
    private readonly addAlias: AddGroupAlias,
    private readonly renameAlias: RenameGroupAlias,
    private readonly reorderAliases: ReorderGroupAliases,
    private readonly removeAlias: RemoveGroupAlias,
    private readonly getWidgetAppearance: GetProductGroupWidgetAppearance,
    private readonly configureWidgetAppearanceOf: ConfigureProductGroupWidgetAppearance,
    private readonly getTopics: GetProductGroupTopics,
  ) {}

  /** Every group of the organization, oldest first, with its member ids, how many aliases it has and whether its customer identity is configured. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(productGroupListSchema)
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<ProductGroupList> {
    const groups = orProblem(await this.listGroups.execute({ actor }));
    return { items: groups.map((group) => ({ ...group, memberIds: [...group.memberIds] })) };
  }

  /** ADR-0116 §1: the TENANT_ADMIN creates a group with its name; members, identity, appearance and aliases come after. */
  @Post()
  @UseGuards(AgentAuthGuard)
  @ApiOk(productGroupCreatedSchema, { status: 201, description: 'The group was created' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createProductGroupRequestSchema }) body: CreateProductGroupRequest, @CurrentActor() actor: AgentActorRef): Promise<ProductGroupCreated> {
    const { groupId } = orProblem(await this.createGroup.execute({ actor, name: body.name }));
    return { id: groupId };
  }

  /** One group: its members, how it verifies its customers and its aliases in order, each marked available or not (ADR-0116 §10). */
  @Get(':groupId')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productGroupSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async get(@Param({ schema: groupPath }) path: GroupPath, @CurrentActor() actor: AgentActorRef): Promise<ProductGroup> {
    return toWire(orProblem(await this.getGroup.execute({ actor, groupId: path.groupId })));
  }

  /** The TENANT_ADMIN renames a group (the panel's name; customers never see it). The same name writes nothing. */
  @Put(':groupId/name')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The group has that name' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async rename(@Param({ schema: groupPath }) path: GroupPath, @Body({ schema: renameProductGroupRequestSchema }) body: RenameProductGroupRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.renameGroup.execute({ actor, groupId: path.groupId, name: body.name }));
  }

  /** The TENANT_ADMIN deletes a group with its aliases; its issuer is free again. Tickets that entered through it keep what they stored (ADR-0116 §8). */
  @Delete(':groupId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The group was deleted' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async delete(@Param({ schema: groupPath }) path: GroupPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteGroup.execute({ actor, groupId: path.groupId }));
  }

  /**
   * ADR-0116 §1 with ADR-0023: how the group proves who its customers are, with the body and rules of a product's. 409 `CUSTOMER_ISSUER_TAKEN` when a product or
   * another group uses the issuer. Audited without its content.
   */
  @Put(':groupId/customer-identity')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The group verifies its customers as configured' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async configureCustomerIdentity(
    @Param({ schema: groupPath }) path: GroupPath,
    @Body({ schema: configureCustomerIdentityRequestSchema }) body: ConfigureCustomerIdentityRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<void> {
    const { issuer, jwksUri, publicKeys, algorithms, allowedOrigins } = body;
    orProblem(await this.configureIdentity.execute({ actor, groupId: path.groupId, issuer, jwksUri, publicKeys, algorithms, allowedOrigins }));
  }

  /** ADR-0116 §4: a product of the organization joins the group (an inactive one may). 404 `PRODUCT_NOT_FOUND` for a product the organization does not have. */
  @Post(':groupId/members')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product is a member of the group' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async addMemberTo(@Param({ schema: groupPath }) path: GroupPath, @Body({ schema: addProductGroupMemberRequestSchema }) body: AddProductGroupMemberRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.addMember.execute({ actor, groupId: path.groupId, productId: body.productId }));
  }

  /** ADR-0116 §10: a product leaves the group, and its aliases in the group go with it. */
  @Delete(':groupId/members/:productId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product is no longer a member of the group' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async removeMemberFrom(@Param({ schema: memberPath }) path: MemberPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.removeMember.execute({ actor, groupId: path.groupId, productId: path.productId }));
  }

  /**
   * ADR-0116 §6: an alias that points to a member product (422 `ALIAS_PRODUCT_NOT_IN_GROUP`) and to an active level-1 topic of it (422 `ALIAS_TOPIC_NOT_AVAILABLE`).
   * Its label is the topic's name unless given, unique in the group (409 `ALIAS_LABEL_TAKEN`). It goes last in the order.
   */
  @Post(':groupId/aliases')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productGroupAliasCreatedSchema, { status: 201, description: 'The alias was added' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async addAliasTo(@Param({ schema: groupPath }) path: GroupPath, @Body({ schema: addProductGroupAliasRequestSchema }) body: AddProductGroupAliasRequest, @CurrentActor() actor: AgentActorRef): Promise<ProductGroupAliasCreated> {
    const { aliasId } = orProblem(await this.addAlias.execute({ actor, groupId: path.groupId, productId: body.productId, topicId: body.topicId, label: body.label }));
    return { id: aliasId };
  }

  /** ADR-0116 §6: the whole new order of the aliases, every alias of the group exactly once (422 `INVALID_PRODUCT_GROUP_DATA` otherwise). The widget shows them in it. */
  @Put(':groupId/aliases/order')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The aliases are in that order' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async reorderAliasesOf(@Param({ schema: groupPath }) path: GroupPath, @Body({ schema: reorderProductGroupAliasesRequestSchema }) body: ReorderProductGroupAliasesRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.reorderAliases.execute({ actor, groupId: path.groupId, aliasIds: body.aliasIds }));
  }

  /** The label of an alias; tickets keep the label they stored. The same label writes nothing. */
  @Put(':groupId/aliases/:aliasId/label')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The alias has that label' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async renameAliasOf(@Param({ schema: aliasPath }) path: AliasPath, @Body({ schema: renameProductGroupAliasRequestSchema }) body: RenameProductGroupAliasRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.renameAlias.execute({ actor, groupId: path.groupId, aliasId: path.aliasId, label: body.label }));
  }

  /** The TENANT_ADMIN removes an alias; tickets that entered with it keep it. */
  @Delete(':groupId/aliases/:aliasId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The alias was removed' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async removeAliasOf(@Param({ schema: aliasPath }) path: AliasPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.removeAlias.execute({ actor, groupId: path.groupId, aliasId: path.aliasId }));
  }

  /**
   * ADR-0116 §6: the level-1 topics of each member product, in member order, for the alias editor: archived ones flagged, deeper ones left out. The TENANT_ADMIN reads
   * them as a part of the group, with or without a role in the products (a product's own topic list stays for its members).
   */
  @Get(':groupId/topics')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productGroupTopicsSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async topics(@Param({ schema: groupPath }) path: GroupPath, @CurrentActor() actor: AgentActorRef): Promise<ProductGroupTopics> {
    const items = orProblem(await this.getTopics.execute({ actor, groupId: path.groupId }));
    return { items: items.map((item) => ({ productId: item.productId, topics: item.topics.map((topic) => ({ ...topic })) })) };
  }

  /** ADR-0116 §5: the group's own widget options (empty: it inherits everything), the organization's, and the appearance resolved group > organization > defaults. */
  @Get(':groupId/widget-appearance')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productGroupWidgetAppearanceSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async widgetAppearance(@Param({ schema: groupPath }) path: GroupPath, @CurrentActor() actor: AgentActorRef): Promise<ProductGroupWidgetAppearance> {
    return widgetAppearanceToWire(orProblem(await this.getWidgetAppearance.execute({ actor, groupId: path.groupId })));
  }

  /**
   * ADR-0116 §5 with ADR-0107 §20, §22: the TENANT_ADMIN replaces the group's own widget options. A pair below its contrast once resolved over the organization is 422
   * `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT` with the `violations`, and nothing is saved. A `logo` in the body is ignored and the stored ones kept.
   */
  @Put(':groupId/widget-appearance')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productGroupWidgetAppearanceSchema, { description: 'The widget appearance of the group as it is now' })
  @ApiProblems(401, 403, 404, 409, 500)
  @ApiResponse({ status: 422, description: 'Unprocessable Content', standardSchema: z.union([validationProblemDetailsSchema, widgetAppearanceContrastProblemSchema]) })
  async configureWidgetAppearance(
    @Param({ schema: groupPath }) path: GroupPath,
    @Body({ schema: widgetAppearanceOptionsSchema }) body: WidgetAppearanceOptions,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<ProductGroupWidgetAppearance> {
    return widgetAppearanceToWire(orProblem(await this.configureWidgetAppearanceOf.execute({ actor, groupId: path.groupId, options: body })));
  }
}
