import { z } from 'zod';
import { uuid } from './schemas';

/**
 * ADR-0191: the shape of what the browser sends about the personal data requests. Whether a request may change, whose data they are and what may be erased are the API's. A name and an
 * address travel only in a body, never in the address of a route.
 */
const identityCheck = z.enum(['REGISTERED_EMAIL', 'PRODUCT_SIGN_IN', 'OTHER']);
const address = z.string().min(3).max(254);

export const privacyRequestParams = z.object({ id: uuid });
export const privacyTicketParams = z.object({ id: uuid, ticketId: uuid });
export const privacyTextParams = z.object({ id: uuid, textId: uuid });
const destination = z.enum(['SLACK', 'LINEAR', 'GMAIL']);
export const privacyDestinationParams = z.object({ id: uuid, destination });
export const expiredCopiesParams = z.object({ destination, reason: z.enum(['PEOPLE_WROTE', 'DISCONNECTED', 'NOT_ALLOWED', 'NOT_KNOWN', 'FAILED']) });
export const settleExpiredCopiesBody = z.object({ ids: z.array(uuid).min(1).max(50) }).strict();
export const privacyRequestsQuery = z
  .object({ state: z.enum(['OPEN', 'CLOSED']).optional(), limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().min(1).max(1000).optional() })
  .strict();
export const privacyFrozenQuery = privacyRequestsQuery.omit({ state: true });
export const privacyContactParams = z.object({ contactId: uuid });
/** ADR-0191 §5: nobody is unfrozen before they are told. */
export const privacyUnfreezeBody = z.object({ personTold: z.literal(true) }).strict();
export const privacyCorrectBody = z.object({ contactId: uuid, name: z.string().min(1).max(200).optional(), email: address.optional() }).strict();
export const privacyOpenBody = z
  .object({
    kind: z.enum(['ACCESS', 'PORTABILITY', 'RECTIFICATION', 'ERASURE', 'RESTRICTION', 'OBJECTION']),
    name: z.string().max(200).optional(),
    email: address,
    askedOn: z.iso.date(),
    identityCheck: identityCheck.optional(),
    ticketNumber: z.string().max(20).optional(),
  })
  .strict();
export const privacyIdentityBody = z.object({ identityCheck }).strict();
export const privacyExtensionBody = z.object({ reason: z.enum(['COMPLEX', 'MANY_REQUESTS']) }).strict();
export const privacyRejectionBody = z.object({ reason: z.enum(['IDENTITY_NOT_PROVEN', 'UNFOUNDED_OR_EXCESSIVE', 'LEGAL_DUTY', 'LEGAL_CLAIMS', 'NOT_OURS', 'WITHDRAWN']) }).strict();
export const privacySearchBody = z.object({ text: z.string().min(2).max(254).optional() }).strict();
export const privacyPersonBody = z.object({ contactIds: z.array(uuid).max(50), copyAddresses: z.array(address).max(50) }).strict();
export const privacyKeepBody = z.object({ reason: z.enum(['LEGAL_DUTY', 'LEGAL_CLAIMS']) }).strict();
/** The API counts the characters as it does for every text: the limit here only stops what could never fit. */
export const privacyExtractBody = z.object({ text: z.string().max(20_000) }).strict();
export const privacyFileBody = z.object({ language: z.enum(['es', 'en']) }).strict();
export const privacyConfirmBody = z.object({ number: z.string().min(1).max(20), issues: z.enum(['EMPTY', 'DELETE']).optional() }).strict();

/** ADR-0191 §6: how long the data is kept. The range of a period, and how the audit trail follows the tickets, are the API's to refuse (422 INVALID_DATA_RETENTION). */
const months = z.number().int();
const retentionTerms = { ticketMonths: months, auditMonths: months, products: z.array(z.object({ productId: uuid, ticketMonths: months }).strict()).max(500) };
export const dataRetentionPreviewBody = z.object(retentionTerms).strict();
export const dataRetentionBody = z.object({ ...retentionTerms, expectedVersion: z.number().int().min(0), confirmedTickets: z.number().int().min(0) }).strict();
