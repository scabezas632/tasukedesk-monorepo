import { z } from 'zod';

const id = z.uuid();
/** Trimmed and in one Unicode form, as the domain keeps it (`apps/api/src/bulletins/domain/service-catalog.ts` has the same limits). */
const name = z.string().trim().normalize('NFC').min(1).max(100);
const description = z.string().trim().normalize('NFC').max(300);

/** ADR-0173 §3: a widget is that of a product or of a product group (ADR-0116). */
export const componentWidgetRefSchema = z.strictObject({ kind: z.enum(['PRODUCT', 'PRODUCT_GROUP']), id }).meta({ id: 'ComponentWidgetRef' });
export type ComponentWidgetRef = z.infer<typeof componentWidgetRefSchema>;

/** Where a group, or a component without a group, is seen: every widget (those added later too), or these. */
export const componentVisibilitySchema = z
  .discriminatedUnion('kind', [z.strictObject({ kind: z.literal('ALL') }), z.strictObject({ kind: z.literal('SOME'), widgets: z.array(componentWidgetRefSchema).max(500) })])
  .meta({ id: 'ComponentVisibility' });
export type ComponentVisibility = z.infer<typeof componentVisibilitySchema>;

const componentFields = { id, name: z.string(), description: z.string().optional() };

/** `GET /v1/service-components`: the groups in order with their components, the components without a group, and the widgets of the organization. A response schema is an allowlist. */
export const serviceCatalogSchema = z
  .object({
    groups: z.array(z.object({ id, name: z.string(), visibility: componentVisibilitySchema, components: z.array(z.object(componentFields)) })),
    components: z.array(z.object({ ...componentFields, visibility: componentVisibilitySchema })),
    widgets: z.array(z.object({ kind: z.enum(['PRODUCT', 'PRODUCT_GROUP']), id, name: z.string(), products: z.array(z.string()) })),
  })
  .meta({ id: 'ServiceCatalog' });
export type ServiceCatalog = z.infer<typeof serviceCatalogSchema>;

export const componentGroupCreatedSchema = z.object({ id }).meta({ id: 'ComponentGroupCreated' });
export type ComponentGroupCreated = z.infer<typeof componentGroupCreatedSchema>;
export const serviceComponentCreatedSchema = z.object({ id }).meta({ id: 'ServiceComponentCreated' });
export type ServiceComponentCreated = z.infer<typeof serviceComponentCreatedSchema>;

export const createComponentGroupRequestSchema = z.strictObject({ name, visibility: componentVisibilitySchema.optional() }).meta({ id: 'CreateComponentGroupRequest' });
export type CreateComponentGroupRequest = z.infer<typeof createComponentGroupRequestSchema>;
export const updateComponentGroupRequestSchema = z.strictObject({ name, visibility: componentVisibilitySchema }).meta({ id: 'UpdateComponentGroupRequest' });
export type UpdateComponentGroupRequest = z.infer<typeof updateComponentGroupRequestSchema>;
export const componentGroupOrderRequestSchema = z.strictObject({ groupIds: z.array(id).max(20) }).meta({ id: 'ComponentGroupOrderRequest' });
export type ComponentGroupOrderRequest = z.infer<typeof componentGroupOrderRequestSchema>;

/** `visibility` only for a component without a group (ADR-0173 §3): the use case refuses it inside one. */
export const createServiceComponentRequestSchema = z
  .strictObject({ name, description: description.optional(), groupId: id.nullable().optional(), visibility: componentVisibilitySchema.optional() })
  .meta({ id: 'CreateServiceComponentRequest' });
export type CreateServiceComponentRequest = z.infer<typeof createServiceComponentRequestSchema>;
/** Replaces the component: a description left out is removed. */
export const updateServiceComponentRequestSchema = z
  .strictObject({ name, description: description.optional(), groupId: id.nullable(), visibility: componentVisibilitySchema.optional() })
  .meta({ id: 'UpdateServiceComponentRequest' });
export type UpdateServiceComponentRequest = z.infer<typeof updateServiceComponentRequestSchema>;
export const serviceComponentOrderRequestSchema = z.strictObject({ groupId: id.nullable(), componentIds: z.array(id).max(30) }).meta({ id: 'ServiceComponentOrderRequest' });
export type ServiceComponentOrderRequest = z.infer<typeof serviceComponentOrderRequestSchema>;
