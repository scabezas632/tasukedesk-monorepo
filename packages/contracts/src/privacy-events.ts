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
  /** The officer said who the person is among the contacts: how many, never which. */
  'privacy.request-person-marked': z.strictObject({ requestId: id, contacts: z.int().min(0), addresses: z.int().min(0) }),
  /** One ticket is left out of an erasure, or it is not any more. */
  'privacy.request-ticket-kept': z.strictObject({ requestId: id, ticketId: id, reason: z.enum(['LEGAL_DUTY', 'LEGAL_CLAIMS']) }),
  'privacy.request-ticket-not-kept': z.strictObject({ requestId: id, ticketId: id }),
  /** A message of somebody else, which names the person, is erased too, or it is not any more. */
  'privacy.request-text-chosen': z.strictObject({ requestId: id, messageId: id }),
  'privacy.request-text-not-chosen': z.strictObject({ requestId: id, messageId: id }),
  'privacy.request-answered': facts,
  'privacy.request-rejected': z.strictObject({
    requestId: id,
    reason: z.enum(['IDENTITY_NOT_PROVEN', 'UNFOUNDED_OR_EXCESSIVE', 'LEGAL_DUTY', 'LEGAL_CLAIMS', 'NOT_OURS', 'WITHDRAWN']),
  }),
} as const;

export type PrivacyEventType = keyof typeof privacyEventSchemas;
