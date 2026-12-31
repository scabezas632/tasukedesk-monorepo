import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
const instant = z.iso.datetime();
const day = z.iso.date();

/** ADR-0191 §1: to see the data, to take them away, to correct them, to erase them, to freeze them (`RESTRICTION`), and to object to a use of them. */
export const personalDataRequestKindSchema = z.enum(['ACCESS', 'PORTABILITY', 'RECTIFICATION', 'ERASURE', 'RESTRICTION', 'OBJECTION']);
export type PersonalDataRequestKind = z.infer<typeof personalDataRequestKindSchema>;

/** How the officer knew that it was them: they wrote from the address we have, they signed in to the product, or otherwise. */
export const requesterIdentityCheckSchema = z.enum(['REGISTERED_EMAIL', 'PRODUCT_SIGN_IN', 'OTHER']);
export type RequesterIdentityCheck = z.infer<typeof requesterIdentityCheckSchema>;

export const personalDataRequestExtensionReasonSchema = z.enum(['COMPLEX', 'MANY_REQUESTS']);
export type PersonalDataRequestExtensionReason = z.infer<typeof personalDataRequestExtensionReasonSchema>;

/** `NOT_OURS`: another company decides about those data. `WITHDRAWN`: the person changed their mind, or it was opened by mistake. */
export const personalDataRequestRejectionReasonSchema = z.enum(['IDENTITY_NOT_PROVEN', 'UNFOUNDED_OR_EXCESSIVE', 'LEGAL_DUTY', 'LEGAL_CLAIMS', 'NOT_OURS', 'WITHDRAWN']);
export type PersonalDataRequestRejectionReason = z.infer<typeof personalDataRequestRejectionReasonSchema>;

/**
 * `askedOn`: the day the person asked, of the last year (422 otherwise): the deadline runs from it. `identityCheck` may be written down later. `ticketNumber`: the ticket they asked
 * in, 422 when it does not exist.
 */
export const openPersonalDataRequestRequestSchema = z
  .strictObject({
    kind: personalDataRequestKindSchema,
    name: z.string().trim().normalize('NFC').max(200).optional(),
    email: z.string().trim().min(3).max(254),
    askedOn: day,
    identityCheck: requesterIdentityCheckSchema.optional(),
    ticketNumber: z.string().trim().max(20).optional(),
  })
  .meta({ id: 'OpenPersonalDataRequestRequest' });
export type OpenPersonalDataRequestRequest = z.infer<typeof openPersonalDataRequestRequestSchema>;

/** `number`: what the person is given to ask about it later, `PRI-12`. */
export const personalDataRequestOpenedSchema = z.object({ id, number: z.string() }).meta({ id: 'PersonalDataRequestOpened' });
export type PersonalDataRequestOpened = z.infer<typeof personalDataRequestOpenedSchema>;

export const checkRequesterIdentityRequestSchema = z.strictObject({ identityCheck: requesterIdentityCheckSchema }).meta({ id: 'CheckRequesterIdentityRequest' });
export type CheckRequesterIdentityRequest = z.infer<typeof checkRequesterIdentityRequestSchema>;

export const extendPersonalDataRequestRequestSchema = z.strictObject({ reason: personalDataRequestExtensionReasonSchema }).meta({ id: 'ExtendPersonalDataRequestRequest' });
export type ExtendPersonalDataRequestRequest = z.infer<typeof extendPersonalDataRequestRequestSchema>;

export const rejectPersonalDataRequestRequestSchema = z.strictObject({ reason: personalDataRequestRejectionReasonSchema }).meta({ id: 'RejectPersonalDataRequestRequest' });
export type RejectPersonalDataRequestRequest = z.infer<typeof rejectPersonalDataRequestRequestSchema>;

/** The open ones by their deadline, or the closed ones from the last. */
export const listPersonalDataRequestsQuerySchema = z.strictObject({ state: z.enum(['OPEN', 'CLOSED']).default('OPEN'), limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListPersonalDataRequestsQuery = z.infer<typeof listPersonalDataRequestsQuerySchema>;

/** `displayName` is `null` when the organization does not have that agent any more. */
export const privacyAttendantSchema = z.object({ agentId: id, displayName: z.string().nullable() }).meta({ id: 'PrivacyAttendant' });
export type PrivacyAttendant = z.infer<typeof privacyAttendantSchema>;

/**
 * `person`: who asked, `null` once the request is closed, because only the proof of what was done stays (ADR-0191 §8). `dueOn`: the last day to answer, with its extension if
 * it has one. `outcome`: `null` while it is open.
 */
export const personalDataRequestSchema = z
  .object({
    id,
    number: z.string(),
    kind: personalDataRequestKindSchema,
    person: z.object({ name: z.string().nullable(), email: z.string() }).nullable(),
    askedOn: day,
    dueOn: day,
    identityCheck: requesterIdentityCheckSchema.nullable(),
    ticket: z.object({ id, number: z.string() }).nullable(),
    extension: z.object({ reason: personalDataRequestExtensionReasonSchema, at: instant, by: privacyAttendantSchema }).nullable(),
    outcome: z
      .object({ result: z.enum(['ANSWERED', 'REJECTED']), reason: personalDataRequestRejectionReasonSchema.nullable(), at: instant, by: privacyAttendantSchema })
      .nullable(),
    openedBy: privacyAttendantSchema,
    openedAt: instant,
  })
  .meta({ id: 'PersonalDataRequest' });
export type PersonalDataRequest = z.infer<typeof personalDataRequestSchema>;

export const personalDataRequestPageSchema = z.object({ items: z.array(personalDataRequestSchema), nextCursor: z.string().nullable() }).meta({ id: 'PersonalDataRequestPage' });
export type PersonalDataRequestPage = z.infer<typeof personalDataRequestPageSchema>;
