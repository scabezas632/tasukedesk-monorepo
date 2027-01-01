import { Body, Controller, Delete, Get, Header, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { productSlaSchema, updateProductSlaRequestSchema, acknowledgementSettingsSchema, configureAcknowledgementRequestSchema, configureEscalationNoticeRequestSchema, escalationNoticeSettingsSchema, configureSatisfactionSurveyRequestSchema, satisfactionSurveySettingsSchema, satisfactionSurveyMetricsQuerySchema, satisfactionSurveyMetricsSchema, satisfactionSurveyBreakdownQuerySchema, satisfactionSurveyBreakdownSchema, configureCustomerIdentityRequestSchema, configureReplySettingsRequestSchema, createProductRequestSchema, replySettingsSchema, listProductsQuerySchema, productCreatedSchema, productListSchema, productSchema, renameProductRequestSchema } from '@tasuke/contracts';
import type { ProductSla, UpdateProductSlaRequest, AcknowledgementSettings, EscalationNoticeSettings, ConfigureSatisfactionSurveyRequest, SatisfactionSurveySettings, SatisfactionSurveyMetrics, SatisfactionSurveyMetricsQuery, SatisfactionSurveyBreakdown, SatisfactionSurveyBreakdownQuery, ConfigureCustomerIdentityRequest, ConfigureReplySettingsRequest, CreateProductRequest, ReplySettings, ListProductsQuery, Product, ProductCreated, ProductList, RenameProductRequest } from '@tasuke/contracts';
import { ApiOperation, ApiResponse } from '@nestjs/swagger';
import { configureInternalRequestsRequestSchema, internalRequestSettingsSchema } from '@tasuke/contracts';
import type { ConfigureInternalRequestsRequest, InternalRequestSettings } from '@tasuke/contracts';
import { configureProductMcpContentRequestSchema, productMcpContentSchema } from '@tasuke/contracts';
import type { ConfigureProductMcpContentRequest, ProductMcpContent } from '@tasuke/contracts';
import { configureProductMcpActionsRequestSchema, productMcpActionsSchema } from '@tasuke/contracts';
import type { ConfigureProductMcpActionsRequest, ProductMcpActions } from '@tasuke/contracts';
import { timeInStatusReportSettingsSchema, updateTimeInStatusReportSettingsRequestSchema } from '@tasuke/contracts';
import type { TimeInStatusReportSettings } from '@tasuke/contracts';
import { productWidgetAppearanceSchema, validationProblemDetailsSchema, widgetAppearanceOptionsSchema } from '@tasuke/contracts';
import type { ProductWidgetAppearance, WidgetAppearanceOptions } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConfigureCustomerIdentity } from '../../application/configure-customer-identity.js';
import { ConfigureReplySettings, GetReplySettings } from '../../application/reply-settings.js';
import { GetAcknowledgement } from '../../application/acknowledgement-settings.js';
import { GetEscalationNotice } from '../../application/escalation-notice-settings.js';
import { NoticeSettingsMovedToAutomationRulesError, TimeInStatusReportMovedToDashboardsError } from '../../domain/product.errors.js';
import { mcpActionsOf } from '../../../shared/kernel/mcp-actions.js';
import { mcpContentOf } from '../../../shared/kernel/mcp-content.js';
import { Err } from '../../../shared/kernel/result.js';
import { ConfigureSatisfactionSurvey, GetSatisfactionSurveySettings } from '../../application/satisfaction-survey-settings.js';
import { ConfigureInternalRequests, GetInternalRequestSettings } from '../../application/internal-request-settings.js';
import { ConfigureProductMcpActions, GetProductMcpActions } from '../../application/product-mcp-actions.js';
import { ConfigureProductMcpContent, GetProductMcpContent } from '../../application/product-mcp-content.js';
import { GetTimeInStatusReportSettings } from '../../application/get-time-in-status-report-settings.js';
import { ConfigureProductWidgetAppearance, GetProductWidgetAppearance } from '../../application/product-widget-appearance.js';
import type { ProductWidgetAppearanceView } from '../../application/product-widget-appearance.js';
import { GetSatisfactionSurveyBreakdown } from '../../../analytics/application/get-satisfaction-survey-breakdown.js';
import { GetSatisfactionSurveyMetrics } from '../../../analytics/application/get-satisfaction-survey-metrics.js';
import { CreateProduct } from '../../application/create-product.js';
import { GetProductSla, UpdateProductSla } from '../../application/product-sla.js';
import { WEEKDAYS } from '../../../shared/kernel/business-calendar.js';
import type { ProductSlaSettings } from '../../domain/product-sla.js';
import { GetProduct } from '../../application/get-product.js';
import { ListProducts } from '../../application/list-products.js';
import { RenameProduct } from '../../application/rename-product.js';
import { DeactivateProduct, ReactivateProduct } from '../../application/product-activation.js';
import { DeleteProduct } from '../../application/delete-product.js';
import { GetProductUsages } from '../../application/get-product-usages.js';
import { productUsagesSchema } from '@tasuke/contracts';
import type { ProductUsages } from '@tasuke/contracts';
import type { ProductRow } from '../../application/ports/product.reader.js';

/** The id of a product in a path. Any text up to a bound: what is not a product's id is "not found" (404), the same as an id that does not exist. */
export const productPath = z.object({ productId: z.string().min(1).max(100) });
export type ProductPath = z.infer<typeof productPath>;

/** The wire shape of a row. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare, so the shapes cannot drift apart unnoticed. */
const toWire = (row: ProductRow): Product => ({
  ...row,
  customerIdentity:
    row.customerIdentity === null
      ? null
      : { ...row.customerIdentity, publicKeyIds: [...row.customerIdentity.publicKeyIds], algorithms: [...row.customerIdentity.algorithms], allowedOrigins: [...row.customerIdentity.allowedOrigins] },
});

/** The widget appearance on the wire (ADR-0107): plain JSON values (colours and logo references as text), deep-copied. The response schema is an allowlist. */
const widgetAppearanceToWire = (view: ProductWidgetAppearanceView): ProductWidgetAppearance => JSON.parse(JSON.stringify(view)) as ProductWidgetAppearance;

/** The SLA on the wire (ADR-0058): every weekday, a closed one as no intervals. The response schema is an allowlist. */
const slaToWire = (sla: ProductSlaSettings): ProductSla => ({
  ...sla,
  calendar: { ...sla.calendar, holidays: [...sla.calendar.holidays], weeklySchedule: Object.fromEntries(WEEKDAYS.map((day) => [day, [...(sla.calendar.weeklySchedule[day] ?? [])]])) as ProductSla['calendar']['weeklySchedule'] },
  levelTargets: [...sla.levelTargets],
  unmeasuredTakeTeamIds: [...sla.unmeasuredTakeTeamIds],
});

/** A weekday the request leaves out is closed: it is simply not there. */
const slaFromWire = (body: UpdateProductSlaRequest): ProductSlaSettings => ({
  ...body,
  calendar: { ...body.calendar, weeklySchedule: Object.fromEntries(Object.entries(body.calendar.weeklySchedule).filter(([, intervals]) => intervals !== undefined)) },
});

/**
 * The products over HTTP (ADR-0016, ADR-0017, ADR-0023): an adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err` into a
 * problem (`orProblem`). Every route is an agent's (a Tasuke access token): the guard only authenticates and the use case decides who may (golden rule 9): the tenant admin
 * creates products, and reads them with the PRODUCT_ADMIN of each, who also says how the product verifies its customers. Nothing here knows a rule of the domain.
 */
@Controller({ path: 'products', version: '1' })
export class ProductsController {
  constructor(
    private readonly createProduct: CreateProduct,
    private readonly listProducts: ListProducts,
    private readonly getProduct: GetProduct,
    private readonly configureCustomerIdentity: ConfigureCustomerIdentity,
    private readonly configureReplySettings: ConfigureReplySettings,
    private readonly getReplySettings: GetReplySettings,
    private readonly getAcknowledgement: GetAcknowledgement,
    private readonly getEscalationNotice: GetEscalationNotice,
    private readonly configureSatisfactionSurveyOf: ConfigureSatisfactionSurvey,
    private readonly getSatisfactionSurveySettings: GetSatisfactionSurveySettings,
    private readonly getSatisfactionSurveyMetrics: GetSatisfactionSurveyMetrics,
    private readonly getSatisfactionSurveyBreakdown: GetSatisfactionSurveyBreakdown,
    private readonly updateProductSla: UpdateProductSla,
    private readonly getProductSla: GetProductSla,
    private readonly renameProduct: RenameProduct,
    private readonly getWidgetAppearance: GetProductWidgetAppearance,
    private readonly configureWidgetAppearanceOf: ConfigureProductWidgetAppearance,
    private readonly configureInternalRequestsOf: ConfigureInternalRequests,
    private readonly getInternalRequestSettings: GetInternalRequestSettings,
    private readonly configureMcpContentOf: ConfigureProductMcpContent,
    private readonly getMcpContent: GetProductMcpContent,
    private readonly configureMcpActionsOf: ConfigureProductMcpActions,
    private readonly getMcpActions: GetProductMcpActions,
    private readonly deactivateProduct: DeactivateProduct,
    private readonly reactivateProduct: ReactivateProduct,
    private readonly deleteProduct: DeleteProduct,
    private readonly getProductUsages: GetProductUsages,
    private readonly getTimeInStatusReportSettings: GetTimeInStatusReportSettings,
  ) {}

  /**
   * ADR-0017: a tenant admin creates a product with its name and its immutable prefix (ADR-0018). It is born with its eight statuses, its first workflow, its
   * level-1 help desk «Mesa de ayuda» and its SLA on with the defaults in the IANA zone the request names (ADR-0058 §8: required; an unknown zone is 422
   * `INVALID_PRODUCT_DATA`), in one transaction, so it takes tickets at once (ADR-0030); unless `ownerMembership` is `false`, the creator becomes its
   * PRODUCT_ADMIN and a member of that help desk. 409 when the prefix is taken or the creator can no longer own it, 403 to any agent that is not a tenant admin
   * (a PRODUCT_ADMIN included).
   */
  @Post()
  @UseGuards(AgentAuthGuard)
  @ApiOk(productCreatedSchema, { status: 201, description: 'The product was created, with its statuses, its first workflow and its help desk' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createProductRequestSchema }) body: CreateProductRequest, @CurrentActor() actor: AgentActorRef): Promise<ProductCreated> {
    const { productId } = orProblem(await this.createProduct.execute({ actor, name: body.name, prefix: body.prefix, ownerMembership: body.ownerMembership, timeZone: body.timeZone }));
    return { id: productId };
  }

  /** The products the caller may read, newest first, a page at a time: every product for a tenant admin, the products it runs for a PRODUCT_ADMIN, none for anybody else. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(productListSchema)
  @ApiProblems(401, 403, 422, 500) // 403: an agent of a suspended organization (F17)
  async list(@Query({ schema: listProductsQuerySchema }) query: ListProductsQuery, @CurrentActor() actor: AgentActorRef): Promise<ProductList> {
    const page = orProblem(
      await this.listProducts.execute({
        actor,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map(toWire), nextCursor: page.nextCursor };
  }

  /**
   * One product: its name, prefix and how it verifies its customers (the host that publishes the keys, never their URL). A tenant admin or the PRODUCT_ADMIN of it; 403 to
   * anybody else before it is known whether the product exists. The id may be spelled in any case, and what is not a product's id is a 404.
   */
  @Get(':productId')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async get(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<Product> {
    return toWire(orProblem(await this.getProduct.execute({ actor, productId: path.productId })));
  }

  /**
   * The tenant admin or the PRODUCT_ADMIN of the product renames it, with the rules of the name at creation (422 `INVALID_PRODUCT_DATA` naming `name`). Only the name: the
   * prefix never changes (ADR-0018), and nothing already stored is rewritten. The same name writes nothing. Audited with the id only, never a name. 403 to anybody else
   * before it is known whether the product exists.
   */
  @Put(':productId/name')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product has that name' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async rename(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: renameProductRequestSchema }) body: RenameProductRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.renameProduct.execute({ actor, productId: path.productId, name: body.name }));
  }

  /**
   * ADR-0115 §4: the tenant admin deactivates a product it cannot delete (it has tickets). It stops opening tickets by every channel and authenticating its customers;
   * its tickets, their messages and the configuration stay, and its agents keep working the open ones. Idempotent; audited with the id only. 403 to anybody else, a
   * PRODUCT_ADMIN included, before it is known whether the product exists.
   */
  @Post(':productId/deactivate')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product is inactive' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async deactivate(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deactivateProduct.execute({ actor, productId: path.productId }));
  }

  /** ADR-0115 §4: the tenant admin reactivates a product, which takes tickets again with the configuration it had. Idempotent; audited with the id only. */
  @Post(':productId/reactivate')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product is active' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async reactivate(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.reactivateProduct.execute({ actor, productId: path.productId }));
  }

  /**
   * ADR-0115 §3: where a product is used, for the delete dialog of the tenant admin: how many tickets and escalations relate it (they block a delete), how much of each
   * kind a delete takes with it (counts only) and which agents lose their role in it. 403 to anybody else, a PRODUCT_ADMIN included.
   */
  @Get(':productId/usages')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productUsagesSchema)
  @ApiProblems(401, 403, 404, 500)
  async usages(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<ProductUsages> {
    const usages = orProblem(await this.getProductUsages.execute({ actor, productId: path.productId }));
    return { ...usages, toDelete: { ...usages.toDelete }, agentsLosingRole: usages.agentsLosingRole.map((agent) => ({ ...agent })) };
  }

  /**
   * ADR-0115 §3: the tenant admin deletes a product for good, once deactivated (409 `PRODUCT_ACTIVE` otherwise), when no ticket has it (any state) and no escalation
   * reaches one of its teams: 409 `PRODUCT_HAS_TICKETS` otherwise (it stays deactivated). Everything that exists only for it goes with it in one transaction; its agents stay without their role in it; the audit trail
   * stays and records the deletion with the id only. 403 to anybody else, a PRODUCT_ADMIN included, before it is known whether the product exists.
   */
  @Delete(':productId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product was deleted' })
  @ApiProblems(401, 403, 404, 409, 500)
  async delete(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteProduct.execute({ actor, productId: path.productId }));
  }

  /**
   * ADR-0023: the PRODUCT_ADMIN of the product says how it proves who its customers are: the issuer of their tokens, where the public keys are and which algorithms they
   * are signed with. It replaces what was configured (the same configuration writes nothing). The change is audited without its content: never the issuer or the URL, which
   * a rejection does not repeat either. 409 when another product already uses the issuer. The tenant admin does not run a product it has no membership in (ADR-0017).
   */
  @Put(':productId/customer-identity')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product verifies its customers as configured' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async configureIdentity(
    @Param({ schema: productPath }) path: ProductPath,
    @Body({ schema: configureCustomerIdentityRequestSchema }) body: ConfigureCustomerIdentityRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<void> {
    orProblem(
      await this.configureCustomerIdentity.execute({
        actor,
        productId: path.productId,
        issuer: body.issuer,
        jwksUri: body.jwksUri,
        publicKeys: body.publicKeys,
        algorithms: body.algorithms,
        allowedOrigins: body.allowedOrigins,
      }),
    );
  }

  /** ADR-0008, ADR-0048 §8: how the replies of the product leave, read by every agent with a role in it (the defaults until configured). */
  @Get(':productId/reply-settings')
  @UseGuards(AgentAuthGuard)
  @ApiOk(replySettingsSchema)
  @ApiProblems(401, 403, 404, 500)
  async replySettings(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<ReplySettings> {
    return orProblem(await this.getReplySettings.execute({ actor, productId: path.productId }));
  }

  /**
   * The PRODUCT_ADMIN of the product replaces its reply settings (decisions P4 and P6): the undo window, the sender name, the signature with its smart fields and the customer's
   * language. Audited without their content; a signature with an unknown smart field is 422 `INVALID_REPLY_SETTINGS` naming `signature`.
   */
  @Put(':productId/reply-settings')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The replies of the product leave as configured' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async configureReplies(
    @Param({ schema: productPath }) path: ProductPath,
    @Body({ schema: configureReplySettingsRequestSchema }) body: ConfigureReplySettingsRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<void> {
    orProblem(await this.configureReplySettings.execute({ actor, productId: path.productId, ...body }));
  }

  /**
   * ADR-0050 §1-3: the acknowledgement of new e-mail tickets, read by every agent with a role in the product (off until configured), with the default text to start from.
   * Deprecated (ADR-0085 §9): the pre-created rule «Acuse de recibo» sends it now; this reads what the product stored before.
   */
  @Get(':productId/acknowledgement')
  @ApiOperation({ deprecated: true, summary: 'Legacy acknowledgement setting (read only; see the automation rules)' })
  @UseGuards(AgentAuthGuard)
  @ApiOk(acknowledgementSettingsSchema)
  @ApiProblems(401, 403, 404, 500)
  async acknowledgement(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<AcknowledgementSettings> {
    return orProblem(await this.getAcknowledgement.execute({ actor, productId: path.productId }));
  }

  /**
   * Gone (ADR-0085 §9): the acknowledgement is the product's pre-created rule «Acuse de recibo», configured among its automation rules. Answers 410
   * `NOTICE_SETTINGS_MOVED_TO_AUTOMATION_RULES` to every agent; a well-formed body is still parsed (422 otherwise) so existing SDK clients keep compiling.
   */
  @Put(':productId/acknowledgement')
  @ApiOperation({ deprecated: true, summary: 'Gone: configure the acknowledgement in the automation rules' })
  @UseGuards(AgentAuthGuard)
  @ApiProblems(401, 410, 422, 500)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- parsed and documented only, so existing SDK clients keep compiling
  configureAcknowledgement(@Param({ schema: productPath }) _path: ProductPath, @Body({ schema: configureAcknowledgementRequestSchema }) _body: unknown): never {
    return orProblem(Err(new NoticeSettingsMovedToAutomationRulesError()));
  }

  /**
   * ADR-0053 §1-3: the notice to the customer of an escalated ticket, read by every agent with a role in the product (off until configured), with the suggested text.
   * Deprecated (ADR-0085 §9): the pre-created rule «Aviso al derivar» sends it now; this reads what the product stored before.
   */
  @Get(':productId/escalation-notice')
  @ApiOperation({ deprecated: true, summary: 'Legacy escalation notice setting (read only; see the automation rules)' })
  @UseGuards(AgentAuthGuard)
  @ApiOk(escalationNoticeSettingsSchema)
  @ApiProblems(401, 403, 404, 500)
  async escalationNotice(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<EscalationNoticeSettings> {
    return orProblem(await this.getEscalationNotice.execute({ actor, productId: path.productId }));
  }

  /**
   * Gone (ADR-0085 §9): the escalation notice is the product's pre-created rule «Aviso al derivar», configured among its automation rules. Answers 410
   * `NOTICE_SETTINGS_MOVED_TO_AUTOMATION_RULES` to every agent; a well-formed body is still parsed (422 otherwise) so existing SDK clients keep compiling.
   */
  @Put(':productId/escalation-notice')
  @ApiOperation({ deprecated: true, summary: 'Gone: configure the escalation notice in the automation rules' })
  @UseGuards(AgentAuthGuard)
  @ApiProblems(401, 410, 422, 500)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- parsed and documented only, so existing SDK clients keep compiling
  configureEscalationNotice(@Param({ schema: productPath }) _path: ProductPath, @Body({ schema: configureEscalationNoticeRequestSchema }) _body: unknown): never {
    return orProblem(Err(new NoticeSettingsMovedToAutomationRulesError()));
  }

  /** ADR-0086 §1: the satisfaction survey after a resolution, read by every agent with a role in the product (off until configured), with the suggested text. */
  @Get(':productId/satisfaction-survey')
  @UseGuards(AgentAuthGuard)
  @ApiOk(satisfactionSurveySettingsSchema)
  @ApiProblems(401, 403, 404, 500)
  async satisfactionSurvey(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<SatisfactionSurveySettings> {
    const view = orProblem(await this.getSatisfactionSurveySettings.execute({ actor, productId: path.productId }));
    return { ...view, lowRatingReasons: view.lowRatingReasons.map((reason) => ({ ...reason })), excludedCompanyIds: [...view.excludedCompanyIds], excludedTopicIds: [...view.excludedTopicIds] };
  }

  /**
   * The PRODUCT_ADMIN turns the satisfaction survey on or off and writes its settings (ADR-0086 §1-§2): the template must include `{{survey.link}}` when on; any invalid value is 422
   * `INVALID_SATISFACTION_SURVEY_SETTINGS`. Audited without the text.
   */
  @Put(':productId/satisfaction-survey')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product sends satisfaction surveys as configured' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async configureSatisfactionSurvey(
    @Param({ schema: productPath }) path: ProductPath,
    @Body({ schema: configureSatisfactionSurveyRequestSchema }) body: ConfigureSatisfactionSurveyRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<void> {
    orProblem(await this.configureSatisfactionSurveyOf.execute({ actor, productId: path.productId, ...body }));
  }

  /** ADR-0110 §1: whether the product receives internal requests from the tickets of the other products, read by every agent with a role in it (off until turned on). */
  @Get(':productId/internal-requests')
  @UseGuards(AgentAuthGuard)
  @ApiOk(internalRequestSettingsSchema)
  @ApiProblems(401, 403, 404, 500)
  async internalRequests(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<InternalRequestSettings> {
    return { ...orProblem(await this.getInternalRequestSettings.execute({ actor, productId: path.productId })) };
  }

  /**
   * ADR-0110 §1: the PRODUCT_ADMIN of the product turns «Recibe solicitudes internas» on or off; only then does it appear among the targets of an internal request
   * (`GET /v1/internal-request-targets`). The same value writes nothing. Audited.
   */
  @Put(':productId/internal-requests')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product receives internal requests, or no longer does' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async configureInternalRequests(
    @Param({ schema: productPath }) path: ProductPath,
    @Body({ schema: configureInternalRequestsRequestSchema }) body: ConfigureInternalRequestsRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<void> {
    orProblem(await this.configureInternalRequestsOf.execute({ actor, productId: path.productId, receivesInternalRequests: body.receivesInternalRequests }));
  }

  /**
   * ADR-0104 §7: the kinds of ticket content the product lets MCP clients receive (each also needs the client's permission), off until turned on, with whether
   * the caller may change them. Read by a TENANT_ADMIN (even without a membership) and the product's PRODUCT_ADMIN. Never cached: `mayConfigure` depends on the caller.
   */
  @Get(':productId/mcp-content')
  @UseGuards(AgentAuthGuard)
  @Header('Cache-Control', 'no-store')
  @ApiOk(productMcpContentSchema)
  @ApiProblems(401, 403, 404, 500)
  async mcpContent(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<ProductMcpContent> {
    const view = orProblem(await this.getMcpContent.execute({ actor, productId: path.productId }));
    return { conversation: view.conversation, internalNotes: view.internalNotes, escalationDialogue: view.escalationDialogue, ticketData: view.ticketData, attachments: view.attachments, mayConfigure: view.mayConfigure };
  }

  /**
   * ADR-0104 §7: sets the four MCP content switches of the product: a TENANT_ADMIN in any product (an exception to ADR-0026), its PRODUCT_ADMIN only while the
   * organization delegates it (`/v1/mcp-content-delegation`). The same flags write nothing. Audited with the flags.
   */
  @Put(':productId/mcp-content')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The MCP content switches of the product are as given' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async configureMcpContent(
    @Param({ schema: productPath }) path: ProductPath,
    @Body({ schema: configureProductMcpContentRequestSchema }) body: ConfigureProductMcpContentRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<void> {
    orProblem(await this.configureMcpContentOf.execute({ actor, productId: path.productId, content: mcpContentOf(body) }));
  }

  /**
   * ADR-0153 §5, ADR-0156 §8: whether the product lets MCP clients reply to its tickets as the agent, edit them, add internal notes, escalate them and create
   * their Linear issue (the second key of each: the client also needs its own permission), each off until turned on, with whether the caller may change it. Read by a TENANT_ADMIN (even without a membership) and the product's PRODUCT_ADMIN. Never cached:
   * `mayConfigure` depends on the caller.
   */
  @Get(':productId/mcp-actions')
  @UseGuards(AgentAuthGuard)
  @Header('Cache-Control', 'no-store')
  @ApiOk(productMcpActionsSchema)
  @ApiProblems(401, 403, 404, 500)
  async mcpActions(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<ProductMcpActions> {
    const view = orProblem(await this.getMcpActions.execute({ actor, productId: path.productId }));
    return { reply: view.reply, editTicket: view.editTicket, internalNote: view.internalNote, escalate: view.escalate, linearIssue: view.linearIssue, mayConfigure: view.mayConfigure };
  }

  /**
   * ADR-0153 §5, ADR-0156 §8: sets the MCP actions switches of the product (the four groups of ADR-0156 left out are off): a TENANT_ADMIN in any product (as the MCP content, an exception to ADR-0026), its PRODUCT_ADMIN only
   * while the organization delegates the actions (`/v1/mcp-actions-delegation`, apart from the content's). The same flags write nothing. Audited with the flags.
   */
  @Put(':productId/mcp-actions')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The MCP actions switch of the product is as given' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async configureMcpActions(
    @Param({ schema: productPath }) path: ProductPath,
    @Body({ schema: configureProductMcpActionsRequestSchema }) body: ConfigureProductMcpActionsRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<void> {
    orProblem(await this.configureMcpActionsOf.execute({ actor, productId: path.productId, actions: mcpActionsOf(body) }));
  }

  /**
   * ADR-0114 decision 12: the least role in the product that reads the figures of its time in status (`time-in-status-metrics`), read by every agent with a role in it.
   * Deprecated (ADR-0192 §8): the report dashboards show them now, each with a minimum role of its own; this reads what the product stored before.
   */
  @Get(':productId/time-in-status-report')
  @ApiOperation({ deprecated: true, summary: 'Legacy minimum role of the time in status report (read only; see the report dashboards)' })
  @UseGuards(AgentAuthGuard)
  @ApiOk(timeInStatusReportSettingsSchema)
  @ApiProblems(401, 403, 404, 500)
  async timeInStatusReport(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<TimeInStatusReportSettings> {
    return { ...orProblem(await this.getTimeInStatusReportSettings.execute({ actor, productId: path.productId })) };
  }

  /**
   * Gone (ADR-0192 §8): the report is a dashboard, whose minimum role is set on it. Answers 410 `TIME_IN_STATUS_REPORT_MOVED_TO_DASHBOARDS` to every agent; a
   * well-formed body is still parsed (422 otherwise) so existing SDK clients keep compiling.
   */
  @Put(':productId/time-in-status-report')
  @ApiOperation({ deprecated: true, summary: 'Gone: set the minimum role of a report dashboard' })
  @UseGuards(AgentAuthGuard)
  @ApiProblems(401, 410, 422, 500)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- parsed and documented only, so existing SDK clients keep compiling
  configureTimeInStatusReport(@Param({ schema: productPath }) _path: ProductPath, @Body({ schema: updateTimeInStatusReportSettingsRequestSchema }) _body: unknown): never {
    return orProblem(Err(new TimeInStatusReportMovedToDashboardsError()));
  }

  /**
   * ADR-0107 §17, §22: the widget appearance of the product, read by every agent with a role in it and the tenant admin: its own options (empty: it inherits
   * everything), the organization's options (so the panel can say what each inherited option is) and the appearance resolved product > organization > defaults.
   */
  @Get(':productId/widget-appearance')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productWidgetAppearanceSchema)
  @ApiProblems(401, 403, 404, 500)
  async widgetAppearance(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<ProductWidgetAppearance> {
    return widgetAppearanceToWire(orProblem(await this.getWidgetAppearance.execute({ actor, productId: path.productId })));
  }

  /**
   * ADR-0107 §17, §20, §22 with ADR-0119: the PRODUCT_ADMIN replaces the product's own widget options (an option left out inherits from the organization). The
   * product is resolved over the organization's options and the pairs below their contrast come back in `contrastWarnings`: it is saved anyway (422 only for a
   * body that is not a valid appearance, `INVALID_WIDGET_APPEARANCE`). Audited without the options. The logos are not set here (ADR-0107 §21): a `logo` in the body is ignored and the stored
   * ones are kept; they change through `PUT`/`DELETE .../widget-appearance/logos/{theme}`.
   */
  @Put(':productId/widget-appearance')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productWidgetAppearanceSchema, { description: 'The widget appearance of the product as it is now' })
  @ApiProblems(401, 403, 404, 409, 500)
  @ApiResponse({ status: 422, description: 'Unprocessable Content', standardSchema: validationProblemDetailsSchema })
  async configureWidgetAppearance(
    @Param({ schema: productPath }) path: ProductPath,
    @Body({ schema: widgetAppearanceOptionsSchema }) body: WidgetAppearanceOptions,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<ProductWidgetAppearance> {
    return widgetAppearanceToWire(orProblem(await this.configureWidgetAppearanceOf.execute({ actor, productId: path.productId, options: body })));
  }

  /**
   * ADR-0086 §7: aggregate CSAT metrics for the sent cohort of the product: surveys sent in `[from, to)`, responded whenever they rated. Read by the agents whose role in
   * the product reaches the survey's `reportMinimumRole` (ADR-0089 §3, PRODUCT_ADMIN by default); never by a tenant admin without a role in it (403). `groupId` and
   * `aliasId` keep only the surveys of the tickets that entered through that group or alias (ADR-0116 §15).
   */
  @Get(':productId/satisfaction-survey/metrics')
  @UseGuards(AgentAuthGuard)
  @ApiOk(satisfactionSurveyMetricsSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async satisfactionSurveyMetrics(
    @Param({ schema: productPath }) path: ProductPath,
    @Query({ schema: satisfactionSurveyMetricsQuerySchema }) query: SatisfactionSurveyMetricsQuery,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<SatisfactionSurveyMetrics> {
    const view = orProblem(
      await this.getSatisfactionSurveyMetrics.execute({
        actor,
        productId: path.productId,
        from: new Date(query.from),
        to: new Date(query.to),
        groupId: query.groupId,
        aliasId: query.aliasId,
      }),
    );
    return {
      ...view,
      ratingDistribution: view.ratingDistribution.map((bucket) => ({ ...bucket })),
      lowRatingReasons: view.lowRatingReasons.map((reason) => ({ ...reason })),
    };
  }

  /**
   * The same CSAT metrics broken down by `assignee`, `ownerTeam`, `topic` or `channel` (ADR-0086 §7, ADR-0089 §1): one group per id or channel code, `null` for the surveys
   * without one, by sent count. Ids only, the client names them. The roles of `satisfactionSurveyMetrics` read it, except by assignee, which also needs SUPERVISOR (403).
   */
  @Get(':productId/satisfaction-survey/metrics/breakdown')
  @UseGuards(AgentAuthGuard)
  @ApiOk(satisfactionSurveyBreakdownSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async satisfactionSurveyBreakdown(
    @Param({ schema: productPath }) path: ProductPath,
    @Query({ schema: satisfactionSurveyBreakdownQuerySchema }) query: SatisfactionSurveyBreakdownQuery,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<SatisfactionSurveyBreakdown> {
    const view = orProblem(
      await this.getSatisfactionSurveyBreakdown.execute({
        actor,
        productId: path.productId,
        from: new Date(query.from),
        to: new Date(query.to),
        dimension: query.dimension,
        groupId: query.groupId,
        aliasId: query.aliasId,
      }),
    );
    return { ...view, groups: view.groups.map((group) => ({ ...group })) };
  }

  /** ADR-0058: the SLA of the product (on/off, ON_HOLD pause, business calendar, targets in business minutes), read by every agent with a role in it (ADR-0038). */
  @Get(':productId/sla')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productSlaSchema)
  @ApiProblems(401, 403, 404, 500)
  async sla(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<ProductSla> {
    return slaToWire(orProblem(await this.getProductSla.execute({ actor, productId: path.productId })));
  }

  /**
   * ADR-0058 §8: the PRODUCT_ADMIN of the product replaces its whole SLA: whether its clocks run, the ON_HOLD pause, the business calendar and the targets. A
   * calendar that does not hold or a level used twice is 422 `INVALID_SLA_SETTINGS` naming the field and the kind of problem. Audited without its content.
   */
  @Put(':productId/sla')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The SLA of the product is as configured' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async configureSla(
    @Param({ schema: productPath }) path: ProductPath,
    @Body({ schema: updateProductSlaRequestSchema }) body: UpdateProductSlaRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<void> {
    orProblem(await this.updateProductSla.execute({ actor, productId: path.productId, settings: slaFromWire(body) }));
  }
}
