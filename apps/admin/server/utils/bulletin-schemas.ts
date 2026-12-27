import { z } from 'zod';
import { uuid } from './schemas';

/** ADR-0173 §2: the shape of what the browser sends about the bulletins of Shirase. What is missing to publish, who may do what and whether it changed meanwhile are the API's. */
const impact = z.enum(['DEGRADED', 'DOWN']);
const title = z.string().min(1).max(300);
const text = z.string().max(4000);
const audience = z.discriminatedUnion('kind', [z.object({ kind: z.literal('ALL') }).strict(), z.object({ kind: z.literal('SOME'), companyIds: z.array(uuid).max(500) }).strict()]);
const expectedVersion = z.number().int().min(1);
const instant = z.iso.datetime();
const incident = { kind: z.literal('INCIDENT'), title, audience, components: z.array(z.object({ componentId: uuid, impact }).strict()).max(630) };
const maintenance = { kind: z.literal('MAINTENANCE'), title, audience, components: z.array(z.object({ componentId: uuid }).strict()).max(630) };
/** What an alert brings has no impact until a person says it, and no title while nobody knows what it affects. */
const draftComponents = z.array(z.object({ componentId: uuid, impact: impact.nullable() }).strict()).max(630);
const incidentDraft = { ...incident, components: draftComponents, startedAt: instant.nullable(), stage: z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING']), text };
const maintenanceDraft = { ...maintenance, schedule: z.object({ startsAt: instant.nullable(), endsAt: instant.nullable(), visibleFrom: instant.nullable() }).strict(), text };

export const bulletinParams = z.object({ id: uuid });
export const bulletinUpdateParams = z.object({ id: uuid, updateId: uuid });
export const bulletinComponentParams = z.object({ id: uuid, componentId: uuid });
export const closedBulletinsQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(1000).optional() }).strict();
export const affectedContactsQuery = closedBulletinsQuery;
export const bulletinCreateBody = z.discriminatedUnion('kind', [z.object(incidentDraft).strict(), z.object(maintenanceDraft).strict()]);
export const bulletinDraftBody = z.discriminatedUnion('kind', [z.object({ expectedVersion, ...incidentDraft, title: z.string().max(300) }).strict(), z.object({ expectedVersion, ...maintenanceDraft }).strict()]);
export const bulletinVersionBody = z.object({ expectedVersion }).strict();
export const bulletinJoinBody = z.object({ drafts: z.array(z.object({ id: uuid, expectedVersion }).strict()).min(1).max(50) }).strict();
export const bulletinChangeBody = z.discriminatedUnion('kind', [
  z.object({ expectedVersion, ...incident, components: incident.components.min(1) }).strict(),
  z.object({ expectedVersion, ...maintenance, components: maintenance.components.min(1), schedule: z.object({ startsAt: instant, endsAt: instant, visibleFrom: instant.nullable() }).strict() }).strict(),
]);
export const bulletinPostBody = z.object({ expectedVersion, stage: z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED', 'SCHEDULED', 'IN_PROGRESS', 'FINISHED']), text: text.min(1) }).strict();
export const bulletinCorrectBody = z.object({ expectedVersion, text: text.min(1) }).strict();
