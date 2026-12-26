import { z } from 'zod';
import { uuid } from './schemas';

/** ADR-0173 §2: the shape of what the browser sends about the bulletins of Shirase. What is missing to publish, who may do what and whether it changed meanwhile are the API's. */
const impact = z.enum(['DEGRADED', 'DOWN']);
const title = z.string().min(1).max(300);
const text = z.string().max(4000);
const components = z.array(z.object({ componentId: uuid, impact }).strict()).max(630);
const audience = z.discriminatedUnion('kind', [z.object({ kind: z.literal('ALL') }).strict(), z.object({ kind: z.literal('SOME'), companyIds: z.array(uuid).max(500) }).strict()]);
const expectedVersion = z.number().int().min(1);
const draft = { title, components, audience, startedAt: z.iso.datetime().nullable(), stage: z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING']), text };

export const bulletinParams = z.object({ id: uuid });
export const bulletinUpdateParams = z.object({ id: uuid, updateId: uuid });
export const closedBulletinsQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(1000).optional() }).strict();
export const bulletinCreateBody = z.object(draft).strict();
export const bulletinDraftBody = z.object({ expectedVersion, ...draft }).strict();
export const bulletinVersionBody = z.object({ expectedVersion }).strict();
export const bulletinChangeBody = z.object({ expectedVersion, title, components: components.min(1), audience }).strict();
export const bulletinPostBody = z.object({ expectedVersion, stage: z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED']), text: text.min(1) }).strict();
export const bulletinCorrectBody = z.object({ expectedVersion, text: text.min(1) }).strict();
