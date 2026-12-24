import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  addCustomFieldRequestSchema,
  adoptCustomFieldRequestSchema,
  changeCustomFieldRequestSchema,
  customFieldCatalogSchema,
  customFieldCreatedSchema,
  customerFormQuerySchema,
  customerFormSchema,
  reorderCustomFieldsRequestSchema,
  setTopicFieldRuleRequestSchema,
} from '@tasuke/contracts';
import type { AddCustomFieldRequest, AdoptCustomFieldRequest, ChangeCustomFieldRequest, CustomerForm, CustomerFormQuery, CustomFieldCatalog, CustomFieldCreated, ReorderCustomFieldsRequest, SetTopicFieldRuleRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { ContactAuthGuard, CurrentContact, CurrentCustomerTokenData } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { CustomerTokenData } from '../../../contacts/application/ports/customer-token.verifier.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AddCustomField, ArchiveCustomField, ChangeCustomField, ReorderCustomFields, RestoreCustomField } from '../../application/custom-field-administration.js';
import { AdoptOrganizationCustomField, StopUsingOrganizationCustomField } from '../../application/custom-field-adoption.js';
import { GetCustomerForm, GetCustomFieldCatalog } from '../../application/custom-field-reads.js';
import type { CustomerFormView, CustomFieldCatalogView } from '../../application/custom-field-reads.js';
import { ClearTopicFieldRule, SetTopicFieldRule } from '../../application/topic-field-rules.js';
import { scopeOf } from '../../domain/custom-field-catalog.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** Ids in a path: any text up to a bound; what is not an id of the product's is a 404, never repeated. */
const fieldPath = z.object({ productId: z.string().min(1).max(100), fieldId: z.string().min(1).max(100) });
type FieldPath = z.infer<typeof fieldPath>;
const ruleBodyPath = z.object({ productId: z.string().min(1).max(100), topicId: z.string().min(1).max(100), fieldId: z.string().min(1).max(100) });
type RulePath = z.infer<typeof ruleBodyPath>;

/** The wire shapes. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare, so the shapes cannot drift apart unnoticed. */
const catalogToWire = (view: CustomFieldCatalogView): CustomFieldCatalog => ({
  productId: view.productId,
  maxActiveFields: view.maxActiveFields,
  fields: view.fields.map((f) => ({ ...f, scope: scopeOf(f), options: f.options.map((o) => ({ ...o })), condition: f.condition === null ? null : { ...f.condition, values: [...f.condition.values] } })),
  topicRules: view.topicRules.map((r) => ({ ...r })),
});
const formToWire = (view: CustomerFormView): CustomerForm => ({
  fields: view.fields.map((f) => ({ ...f, options: f.options.map((o) => ({ ...o })), condition: f.condition === null ? null : { ...f.condition, values: [...f.condition.values] } })),
  topics: view.topics.map((t) => ({ ...t, fieldRules: t.fieldRules.map((r) => ({ ...r })) })),
  suggestsArticles: view.suggestsArticles,
});

/**
 * The custom fields of a product over HTTP (ADR-0118 §2, §4, §9): an adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err`
 * into a problem (`orProblem`). The guard only authenticates; the use case decides who may (golden rule 9): any agent with a role in the product reads, its PRODUCT_ADMIN
 * writes. Labels, help texts and options are free text: they are audited and logged nowhere.
 */
@Controller({ version: '1' })
export class CustomFieldsController {
  constructor(
    private readonly getCatalog: GetCustomFieldCatalog,
    private readonly addField: AddCustomField,
    private readonly changeField: ChangeCustomField,
    private readonly reorderFields: ReorderCustomFields,
    private readonly archiveField: ArchiveCustomField,
    private readonly restoreField: RestoreCustomField,
    private readonly setRule: SetTopicFieldRule,
    private readonly clearRule: ClearTopicFieldRule,
    private readonly getCustomerForm: GetCustomerForm,
    private readonly adoptField: AdoptOrganizationCustomField,
    private readonly stopUsingField: StopUsingOrganizationCustomField,
  ) {}

  /** The fields of the product in form order, archived ones included, and the rules its topics fix. Any agent with a role in the product; 403 to anybody else. */
  @Get('products/:productId/custom-fields')
  @UseGuards(AgentAuthGuard)
  @ApiOk(customFieldCatalogSchema)
  @ApiProblems(401, 403, 404, 500)
  async read(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<CustomFieldCatalog> {
    return catalogToWire(orProblem(await this.getCatalog.execute({ actor, productId: path.productId })));
  }

  /**
   * ADR-0118 §2: a PRODUCT_ADMIN adds a MANUAL field. 422 `INVALID_CUSTOM_FIELD_DATA` (naming the `field`), `CUSTOM_FIELD_KEY_TAKEN` (active or archived, any letter case),
   * `CUSTOM_FIELD_LIMIT_REACHED` (20 active) or `CUSTOM_FIELD_CONDITION_INVALID` (with the `reason`).
   */
  @Post('products/:productId/custom-fields')
  @UseGuards(AgentAuthGuard)
  @ApiOk(customFieldCreatedSchema, { status: 201, description: 'The field was added' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async add(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: addCustomFieldRequestSchema }) body: AddCustomFieldRequest, @CurrentActor() actor: AgentActorRef): Promise<CustomFieldCreated> {
    const { fieldId } = orProblem(await this.addField.execute({ actor, productId: path.productId, field: body }));
    return { id: fieldId };
  }

  /** The order of the form: every active field once. 422 `INVALID_CUSTOM_FIELD_DATA` (`field: fieldIds`) otherwise. Declared before `:fieldId`, which it would match. */
  @Put('products/:productId/custom-fields/order')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The fields are in that order' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async reorder(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: reorderCustomFieldsRequestSchema }) body: ReorderCustomFieldsRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.reorderFields.execute({ actor, productId: path.productId, fieldIds: body.fieldIds }));
  }

  /**
   * ADR-0118 §2: replaces the editable part of an active field (key, type, fill, source and trust never change). 409 `CUSTOM_FIELD_ARCHIVED`, or `CUSTOM_FIELD_CONTROLS_OTHERS` with the
   * `dependentFieldId` whose condition the change would break (an option it uses, a chain made too deep). For an adopted field (ADR-0120 §3) the label, help and options
   * sent must be the organization's: 409 `CUSTOM_FIELD_SHARED_WITH_ORGANIZATION` otherwise.
   */
  @Put('products/:productId/custom-fields/:fieldId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The field has that definition' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async change(@Param({ schema: fieldPath }) path: FieldPath, @Body({ schema: changeCustomFieldRequestSchema }) body: ChangeCustomFieldRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.changeField.execute({ actor, productId: path.productId, fieldId: path.fieldId, field: body }));
  }

  /** ADR-0118 §2, §4: archives a field (idempotent) and drops its topic rules. 409 `CUSTOM_FIELD_CONTROLS_OTHERS` while it controls an active field. */
  @Post('products/:productId/custom-fields/:fieldId/archive')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The field is archived' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async archive(@Param({ schema: fieldPath }) path: FieldPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.archiveField.execute({ actor, productId: path.productId, fieldId: path.fieldId }));
  }

  /** Restores an archived field (idempotent). 422 `CUSTOM_FIELD_LIMIT_REACHED`, or `CUSTOM_FIELD_CONDITION_INVALID` when its controller was archived meanwhile. */
  @Post('products/:productId/custom-fields/:fieldId/restore')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The field is active' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async restore(@Param({ schema: fieldPath }) path: FieldPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.restoreField.execute({ actor, productId: path.productId, fieldId: path.fieldId }));
  }

  /**
   * ADR-0120 §2, §4: the PRODUCT_ADMIN adopts the organization field `fieldId` in the product, with the same id and the `defaultRule` given (`OPTIONAL` when absent);
   * adopting one the product stopped using restores its entry (idempotent). 404 `ORGANIZATION_CUSTOM_FIELD_NOT_FOUND`, 409 `ORGANIZATION_CUSTOM_FIELD_ARCHIVED`, 422
   * `CUSTOM_FIELD_KEY_TAKEN` (a field of the product has its key) or `CUSTOM_FIELD_LIMIT_REACHED`.
   */
  @Post('products/:productId/custom-fields/:fieldId/adopt')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product uses the field of the organization' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async adopt(@Param({ schema: fieldPath }) path: FieldPath, @Body({ schema: adoptCustomFieldRequestSchema }) body: AdoptCustomFieldRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.adoptField.execute({ actor, productId: path.productId, fieldId: path.fieldId, defaultRule: body.defaultRule }));
  }

  /**
   * ADR-0120 §7: the product stops using an adopted field: only its entry is archived and its topic rules dropped (idempotent); the other products keep it. 404 for a
   * field of the product itself (archive it instead), 409 `CUSTOM_FIELD_CONTROLS_OTHERS` while it controls an active field.
   */
  @Post('products/:productId/custom-fields/:fieldId/stop-using')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The product no longer uses the field' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async stopUsing(@Param({ schema: fieldPath }) path: FieldPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.stopUsingField.execute({ actor, productId: path.productId, fieldId: path.fieldId }));
  }

  /** ADR-0118 §4: the topic fixes the rule of an active field, for itself and the subtopics that inherit it. 409 `TOPIC_ARCHIVED` or `CUSTOM_FIELD_ARCHIVED`. */
  @Put('products/:productId/topics/:topicId/field-rules/:fieldId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The topic fixes that rule' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async setFieldRule(@Param({ schema: ruleBodyPath }) path: RulePath, @Body({ schema: setTopicFieldRuleRequestSchema }) body: SetTopicFieldRuleRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setRule.execute({ actor, productId: path.productId, topicId: path.topicId, fieldId: path.fieldId, rule: body.rule }));
  }

  /** ADR-0118 §9 «Volver a heredar»: the topic stops fixing the rule of the field (idempotent). */
  @Delete('products/:productId/topics/:topicId/field-rules/:fieldId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The topic inherits the rule of the field' })
  @ApiProblems(401, 403, 404, 409, 500)
  async clearFieldRule(@Param({ schema: ruleBodyPath }) path: RulePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.clearRule.execute({ actor, productId: path.productId, topicId: path.topicId, fieldId: path.fieldId }));
  }

  /**
   * ADR-0118 §7, §10: the form of a new ticket for the customer's widget, beside "my topics" under `/v1/me`: the active MANUAL and SUGGESTED fields of the product of the
   * token (a HOST one with the options this request's token signed, left out without them) and the rules of
   * its active topics, so the widget evaluates the form locally with the API's resolver. Only a customer gets in (`ContactAuthGuard`). A group's widget (ADR-0116) names
   * the alias the customer chose (`aliasId`) and reads that alias's product's form; 422 `CUSTOMER_FORM_REQUIRES_ALIAS` without one, and 422 `ALIAS_NOT_AVAILABLE` for one
   * the group does not offer now or one sent through a product's widget. `suggestsArticles` (ADR-0170 §4) says whether the widget offers articles before the ticket. The use case decides who reads which form (golden rule 9).
   */
  @Get('me/form')
  @UseGuards(ContactAuthGuard)
  @ApiOk(customerFormSchema)
  @ApiProblems(401, 403, 422, 500, 503) // 422: CUSTOMER_FORM_REQUIRES_ALIAS, ALIAS_NOT_AVAILABLE, and a query the schema refuses
  async customerForm(@Query({ schema: customerFormQuerySchema }) query: CustomerFormQuery, @CurrentContact() actor: ContactActor, @CurrentCustomerTokenData() token: CustomerTokenData): Promise<CustomerForm> {
    // ADR-0118 §7: the HOST options come from the token this request was verified with, never from the widget.
    return formToWire(orProblem(await this.getCustomerForm.execute({ actor, aliasId: query.aliasId, hostOptions: token.fieldOptions })));
  }
}
