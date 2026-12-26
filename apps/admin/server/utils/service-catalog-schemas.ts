import { z } from 'zod';
import { uuid } from './schemas';

/** ADR-0173 §3: the shape of what the browser sends about the components of Shirase. Unique names, limits, widgets and who may change anything are the API's. */
const name = z.string().min(1).max(200);
const widgetRef = z.object({ kind: z.enum(['PRODUCT', 'PRODUCT_GROUP']), id: uuid }).strict();
const visibility = z.discriminatedUnion('kind', [z.object({ kind: z.literal('ALL') }).strict(), z.object({ kind: z.literal('SOME'), widgets: z.array(widgetRef).max(500) }).strict()]);

export const componentEntryParams = z.object({ id: uuid });
export const componentGroupAddBody = z.object({ name, visibility: visibility.optional() }).strict();
export const componentGroupChangeBody = z.object({ name, visibility }).strict();
export const componentGroupOrderBody = z.object({ groupIds: z.array(uuid).max(20) }).strict();
const component = { name, description: z.string().max(600).optional(), visibility: visibility.optional() };
export const serviceComponentAddBody = z.object({ ...component, groupId: uuid.nullable().optional() }).strict();
export const serviceComponentChangeBody = z.object({ ...component, groupId: uuid.nullable() }).strict();
export const serviceComponentOrderBody = z.object({ groupId: uuid.nullable(), componentIds: z.array(uuid).max(30) }).strict();
