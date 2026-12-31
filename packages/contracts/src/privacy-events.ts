import { z } from 'zod';

const id = z.uuid();
const facts = z.strictObject({ requestId: id });

/**
 * Payload contract of the privacy events (outbox, ADR-0021, ADR-0191 §8). Ids and closed facts only: never the name nor the address of who asked, which a strict object
 * refuses. Who attended it is the envelope's actor.
 */
export const privacyEventSchemas = {
  /** Somebody asked about their data. `ticketId`: the ticket they asked in, if any. */
  'privacy.request-opened': z.strictObject({
    requestId: id,
    number: z.string().regex(/^PRI-\d{1,9}$/),
    kind: z.enum(['ACCESS', 'PORTABILITY', 'RECTIFICATION', 'ERASURE', 'RESTRICTION', 'OBJECTION']),
    ticketId: id.nullable(),
  }),
  'privacy.request-identity-checked': z.strictObject({ requestId: id, identityCheck: z.enum(['REGISTERED_EMAIL', 'PRODUCT_SIGN_IN', 'OTHER']) }),
  'privacy.request-extended': z.strictObject({ requestId: id, reason: z.enum(['COMPLEX', 'MANY_REQUESTS']) }),
  'privacy.request-answered': facts,
  'privacy.request-rejected': z.strictObject({
    requestId: id,
    reason: z.enum(['IDENTITY_NOT_PROVEN', 'UNFOUNDED_OR_EXCESSIVE', 'LEGAL_DUTY', 'LEGAL_CLAIMS', 'NOT_OURS', 'WITHDRAWN']),
  }),
} as const;

export type PrivacyEventType = keyof typeof privacyEventSchemas;
