import { z } from 'zod';

const id = z.uuid();
const facts = z.strictObject({ requestId: id });
const reached = z.strictObject({ requestId: id, tickets: z.int().min(0), inCopy: z.int().min(0), texts: z.int().min(0) });
const outside = z.strictObject({ requestId: id, destination: z.enum(['SLACK', 'LINEAR', 'GMAIL']) });
const expiredCopies = z.strictObject({
  destination: z.enum(['SLACK', 'LINEAR', 'GMAIL']),
  reason: z.enum(['PEOPLE_WROTE', 'DISCONNECTED', 'NOT_ALLOWED', 'NOT_KNOWN', 'FAILED']),
  copies: z.int().min(1),
});
const months = z.int().min(1).max(120);
const erasingContext = z.enum(['ticketing', 'escalations', 'satisfaction', 'knowledge', 'notifications', 'contacts']);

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
  'privacy.request-text-chosen': z.strictObject({ requestId: id, textId: id }),
  'privacy.request-text-not-chosen': z.strictObject({ requestId: id, textId: id }),
  /** ADR-0191 §4: an erasure, from its confirmation to its end. `erasure-blocked`: a ticket was opened again, so it did not start. */
  'privacy.request-erasure-confirmed': z.strictObject({ requestId: id, startsAt: z.iso.datetime() }),
  'privacy.request-erasure-cancelled': facts,
  'privacy.request-erasure-blocked': facts,
  /** How much it goes over, never which. `erasure-widened`: it found more while it ran. */
  'privacy.request-erasure-started': reached,
  'privacy.request-erasure-widened': reached,
  'privacy.request-erasure-step-done': z.strictObject({ requestId: id, context: erasingContext }),
  /** `remaining`: how many documents still held something of the person; `null` when the step broke. */
  'privacy.request-erasure-step-failed': z.strictObject({ requestId: id, context: erasingContext, remaining: z.int().min(0).nullable() }),
  'privacy.request-erasure-retried': facts,
  'privacy.request-erasure-finished': facts,
  /** ADR-0191 §7: what was copied there is erased, because Tasuke Desk removed it or because somebody said that they did, or that was a mistake. */
  'privacy.request-external-copies-erased': outside,
  'privacy.request-external-copies-pending': outside,
  /** Somebody asked to try again with what could not be removed there. */
  'privacy.request-external-copies-retried': outside,
  /** The same, of the tickets whose period was over and nobody asked for: of how many copies, and why they had stopped. */
  'privacy.expired-copies-retried': expiredCopies,
  'privacy.expired-copies-erased': expiredCopies,
  /** ADR-0191 §3: the file with the data of who asked. The extract of what is internal is never here, nor who the person is. */
  'privacy.request-extract-written': facts,
  'privacy.request-file-asked': z.strictObject({ requestId: id, language: z.enum(['es', 'en']) }),
  /** What it carries, counted. `withheld`: the internal texts it leaves out. */
  'privacy.request-file-ready': z.strictObject({ requestId: id, tickets: z.int().min(0), messages: z.int().min(0), files: z.int().min(0), withheld: z.int().min(0) }),
  'privacy.request-file-failed': facts,
  /** Somebody took it: once for each time. */
  'privacy.request-file-downloaded': facts,
  /** Its seven days were over, or what it says changed. */
  'privacy.request-file-deleted': facts,
  /** ADR-0191 §5: the person accepts that an open ticket goes on although their data are frozen, or not any more. */
  'privacy.request-ticket-accepted': z.strictObject({ requestId: id, ticketId: id }),
  'privacy.request-ticket-not-accepted': z.strictObject({ requestId: id, ticketId: id }),
  /** The data of the person are frozen: how many contacts, how many tickets, and how many go on until they end. */
  'privacy.request-frozen': z.strictObject({ requestId: id, contacts: z.int().min(1), tickets: z.int().min(0), goingOn: z.int().min(0) }),
  /** Somebody it froze was unfrozen while it was open: it is not done any more. */
  'privacy.request-unfrozen': facts,
  /** ADR-0191 §5: the name or the address of a contact was corrected, and in how many tickets. Never the values. */
  'privacy.request-corrected': z.strictObject({ requestId: id, fields: z.array(z.enum(['NAME', 'EMAIL'])).min(1).max(2), tickets: z.int().min(0) }),
  'privacy.request-answered': facts,
  'privacy.request-rejected': z.strictObject({
    requestId: id,
    reason: z.enum(['IDENTITY_NOT_PROVEN', 'UNFOUNDED_OR_EXCESSIVE', 'LEGAL_DUTY', 'LEGAL_CLAIMS', 'NOT_OURS', 'WITHDRAWN']),
  }),
  /** ADR-0191 §6: how long the organization keeps its data, from now on. `tickets`: how many it reached that day, as whoever saved it confirmed. */
  'privacy.retention-configured': z.strictObject({ ticketMonths: months, auditMonths: months, tickets: z.int().min(0) }),
  /** With it, the period of one product changed. `null`: it has none of its own any more. */
  'privacy.product-retention-configured': z.strictObject({ productId: id, ticketMonths: months.nullable() }),
  /** One batch of what was kept for longer than its period was deleted: of what kind, and how many. */
  'privacy.retention-applied': z.strictObject({ kind: z.enum(['TICKETS', 'CONTACTS', 'EVENTS', 'AUDIT']), deleted: z.int().min(1) }),
} as const;

export type PrivacyEventType = keyof typeof privacyEventSchemas;
