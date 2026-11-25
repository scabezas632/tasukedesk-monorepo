import { Body, Controller, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import {
  addOrganizationCustomFieldRequestSchema,
  adoptOrganizationCustomFieldInProductsRequestSchema,
  bulkAdoptionResultSchema,
  changeOrganizationCustomFieldRequestSchema,
  customFieldCreatedSchema,
  customFieldUnificationSchema,
  customFieldUnificationsSchema,
  requestCustomFieldUnificationRequestSchema,
  organizationCustomFieldCatalogSchema,
  promoteCustomFieldToOrganizationRequestSchema,
} from '@tasuke/contracts';
import type {
  AddOrganizationCustomFieldRequest,
  AdoptOrganizationCustomFieldInProductsRequest,
  BulkAdoptionResult,
  ChangeOrganizationCustomFieldRequest,
  CustomFieldCreated,
  CustomFieldUnification,
  CustomFieldUnifications,
  OrganizationCustomFieldCatalog,
  RequestCustomFieldUnificationRequest,
  PromoteCustomFieldToOrganizationRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AdoptOrganizationCustomFieldInProducts } from '../../application/custom-field-adoption.js';
import {
  AddOrganizationCustomField,
  ArchiveOrganizationCustomField,
  ChangeOrganizationCustomField,
  GetOrganizationCustomFieldCatalog,
  RestoreOrganizationCustomField,
} from '../../application/organization-custom-field-administration.js';
import { PromoteCustomFieldToOrganization } from '../../application/organization-custom-field-promotion.js';
import { GetCustomFieldUnification, GetCustomFieldUnifications, RequestCustomFieldUnification } from '../../application/custom-field-unification-requests.js';
import type { CustomFieldUnificationView } from '../../application/custom-field-unification-requests.js';

/** An id in a path: any text up to a bound; what is not a field of the organization is a 404, never repeated. */
const fieldPath = z.object({ fieldId: z.string().min(1).max(100) });
type FieldPath = z.infer<typeof fieldPath>;
const unificationPath = fieldPath.extend({ unificationId: z.string().min(1).max(100) });
type UnificationPath = z.infer<typeof unificationPath>;

const unificationToWire = (u: CustomFieldUnificationView): CustomFieldUnification => ({
  id: u.id,
  productId: u.productId,
  localFieldId: u.localFieldId,
  status: u.status,
  ticketsAtStart: u.ticketsAtStart,
  rewritten: { ...u.rewritten },
  startedAt: u.startedAt.toISOString(),
  completedAt: u.completedAt === null ? null : u.completedAt.toISOString(),
  failureReason: u.failureReason,
  failedAt: u.failedAt === null ? null : u.failedAt.toISOString(),
});

/**
 * The organization's custom field catalog over HTTP (ADR-0120 §1, §2, §6, §7, §11): an adapter that translates a request into a command with an identified actor (golden
 * rule 3) and an `Err` into a problem. The guard only authenticates; the use cases decide (golden rule 9): the tenant admin keeps the catalog, and a PRODUCT_ADMIN of some
 * product also reads it. Labels, help texts and options are free text: logged and audited nowhere (only the field id and key are, §6).
 */
@Controller({ path: 'organization/custom-fields', version: '1' })
export class OrganizationCustomFieldsController {
  constructor(
    private readonly getCatalog: GetOrganizationCustomFieldCatalog,
    private readonly addField: AddOrganizationCustomField,
    private readonly changeField: ChangeOrganizationCustomField,
    private readonly archiveField: ArchiveOrganizationCustomField,
    private readonly restoreField: RestoreOrganizationCustomField,
    private readonly adoptInProducts: AdoptOrganizationCustomFieldInProducts,
    private readonly promoteField: PromoteCustomFieldToOrganization,
    private readonly requestUnification: RequestCustomFieldUnification,
    private readonly readUnifications: GetCustomFieldUnifications,
    private readonly readUnification: GetCustomFieldUnification,
  ) {}

  /** Every field of the organization, archived ones included. The tenant admin (each field with the products using it, §12), or a PRODUCT_ADMIN of some product (who adopts from it, without them); 403 to anybody else. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(organizationCustomFieldCatalogSchema)
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<OrganizationCustomFieldCatalog> {
    const view = orProblem(await this.getCatalog.execute({ actor }));
    return {
      maxActiveFields: view.maxActiveFields,
      fields: view.fields.map(({ adoptedBy, ...f }) => ({
        ...f,
        options: f.options.map((o) => ({ ...o })),
        ...(adoptedBy === undefined ? {} : { adoptedBy: adoptedBy.map((a) => ({ ...a })) }),
      })),
    };
  }

  /** §1: the tenant admin adds a field. 422 `INVALID_CUSTOM_FIELD_DATA` (naming the `field`), `ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN` or `ORGANIZATION_CUSTOM_FIELD_LIMIT_REACHED` (30). */
  @Post()
  @UseGuards(AgentAuthGuard)
  @ApiOk(customFieldCreatedSchema, { status: 201, description: 'The field was added' })
  @ApiProblems(401, 403, 409, 422, 500)
  async add(@Body({ schema: addOrganizationCustomFieldRequestSchema }) body: AddOrganizationCustomFieldRequest, @CurrentActor() actor: AgentActorRef): Promise<CustomFieldCreated> {
    const { fieldId } = orProblem(await this.addField.execute({ actor, field: body }));
    return { id: fieldId };
  }

  /**
   * §5 «Promover»: the field of a product becomes the organization's with the SAME id (answered), its entry in the product adopted; no ticket changes. A static path
   * (`promotions`) with the product and field in the body, because the field is the product's, not yet one of this collection. 404 `PRODUCT_NOT_FOUND` or
   * `CUSTOM_FIELD_NOT_FOUND`; 409 `CUSTOM_FIELD_ARCHIVED` or `CUSTOM_FIELD_SHARED_WITH_ORGANIZATION` (already adopted); 422 `ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN` or
   * `ORGANIZATION_CUSTOM_FIELD_LIMIT_REACHED`.
   */
  @Post('promotions')
  @UseGuards(AgentAuthGuard)
  @ApiOk(customFieldCreatedSchema, { status: 201, description: 'The field belongs to the organization, with the same id' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async promote(@Body({ schema: promoteCustomFieldToOrganizationRequestSchema }) body: PromoteCustomFieldToOrganizationRequest, @CurrentActor() actor: AgentActorRef): Promise<CustomFieldCreated> {
    const { fieldId } = orProblem(await this.promoteField.execute({ actor, productId: body.productId, fieldId: body.fieldId }));
    return { id: fieldId };
  }

  /** §2-§3: replaces the label, help and options every adopting product reads. 409 `ORGANIZATION_CUSTOM_FIELD_ARCHIVED`, or `ORGANIZATION_CUSTOM_FIELD_IN_USE` with the `productIds` whose conditions compare a removed option. */
  @Put(':fieldId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The field has that definition' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async change(@Param({ schema: fieldPath }) path: FieldPath, @Body({ schema: changeOrganizationCustomFieldRequestSchema }) body: ChangeOrganizationCustomFieldRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.changeField.execute({ actor, fieldId: path.fieldId, field: body }));
  }

  /** §7: archives the field (idempotent) and the entry of every product that adopted it. 409 `ORGANIZATION_CUSTOM_FIELD_IN_USE` with the `productIds` where it controls an active field. */
  @Post(':fieldId/archive')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The field is archived in the organization and in every product' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async archive(@Param({ schema: fieldPath }) path: FieldPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.archiveField.execute({ actor, fieldId: path.fieldId }));
  }

  /** §7: restores the field (idempotent); no product uses it again until it adopts it. 422 `ORGANIZATION_CUSTOM_FIELD_LIMIT_REACHED`. */
  @Post(':fieldId/restore')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The field is active in the organization' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async restore(@Param({ schema: fieldPath }) path: FieldPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.restoreField.execute({ actor, fieldId: path.fieldId }));
  }

  /**
   * §5 «Unificar», §12, tenant admin only: the products whose own active field has the key of this field, each with how many tickets hold a value (never which,
   * ADR-0017) and whether it can be unified, else the first requirement that fails (`reason`); and every unification into this field, newest first.
   */
  @Get(':fieldId/unifications')
  @UseGuards(AgentAuthGuard)
  @ApiOk(customFieldUnificationsSchema)
  @ApiProblems(401, 403, 404, 500)
  async unifications(@Param({ schema: fieldPath }) path: FieldPath, @CurrentActor() actor: AgentActorRef): Promise<CustomFieldUnifications> {
    const view = orProblem(await this.readUnifications.execute({ actor, fieldId: path.fieldId }));
    return { candidates: view.candidates.map((c) => ({ ...c })), unifications: view.unifications.map(unificationToWire) };
  }

  /**
   * §5 «Unificar»: unifies a product's own field into this field of the organization, in a background task; the field of the product is read only until it ends.
   * Under this field's path (the target is one of this collection), with the product and its field in the body. A repeated request answers the running unification.
   * 404 `ORGANIZATION_CUSTOM_FIELD_NOT_FOUND`, `PRODUCT_NOT_FOUND` or `CUSTOM_FIELD_NOT_FOUND`; 409 `CUSTOM_FIELD_UNIFICATION_INELIGIBLE` (with `reason`),
   * `CUSTOM_FIELD_UNIFYING`, `CUSTOM_FIELD_ARCHIVED`, `CUSTOM_FIELD_SHARED_WITH_ORGANIZATION` or `ORGANIZATION_CUSTOM_FIELD_ARCHIVED`.
   */
  @Post(':fieldId/unifications')
  @UseGuards(AgentAuthGuard)
  @ApiOk(customFieldUnificationSchema, { status: 201, description: 'The unification runs' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async unify(@Param({ schema: fieldPath }) path: FieldPath, @Body({ schema: requestCustomFieldUnificationRequestSchema }) body: RequestCustomFieldUnificationRequest, @CurrentActor() actor: AgentActorRef): Promise<CustomFieldUnification> {
    return unificationToWire(orProblem(await this.requestUnification.execute({ actor, fieldId: path.fieldId, productId: body.productId, localFieldId: body.localFieldId })));
  }

  /** §5: one unification into this field and its progress, tenant admin only. 404 `CUSTOM_FIELD_UNIFICATION_NOT_FOUND`, also for one into another field. */
  @Get(':fieldId/unifications/:unificationId')
  @UseGuards(AgentAuthGuard)
  @ApiOk(customFieldUnificationSchema)
  @ApiProblems(401, 403, 404, 500)
  async unification(@Param({ schema: unificationPath }) path: UnificationPath, @CurrentActor() actor: AgentActorRef): Promise<CustomFieldUnification> {
    return unificationToWire(orProblem(await this.readUnification.execute({ actor, fieldId: path.fieldId, unificationId: path.unificationId })));
  }

  /**
   * §2: the tenant admin adopts the field in several products at once, each with `HIDDEN` (`OPTIONAL` for a CONTEXT field). Answers what happened in each product;
   * 404 for an unknown field, 409 `ORGANIZATION_CUSTOM_FIELD_ARCHIVED`, 422 `INVALID_CUSTOM_FIELD_DATA` (`field: productIds`) for a repeated product.
   */
  @Post(':fieldId/adoptions')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(bulkAdoptionResultSchema, { status: 200, description: 'What happened in each product' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async adopt(@Param({ schema: fieldPath }) path: FieldPath, @Body({ schema: adoptOrganizationCustomFieldInProductsRequestSchema }) body: AdoptOrganizationCustomFieldInProductsRequest, @CurrentActor() actor: AgentActorRef): Promise<BulkAdoptionResult> {
    const result = orProblem(await this.adoptInProducts.execute({ actor, fieldId: path.fieldId, productIds: body.productIds }));
    return { products: result.products.map((p) => ({ ...p })) };
  }
}
