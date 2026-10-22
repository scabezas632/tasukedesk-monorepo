import { z } from 'zod';

const id = z.uuid();
/** ADR-0078 §2: who a quick reply belongs to inside its product. */
const scope = z.enum(['PRODUCT', 'TEAM', 'PERSONAL']);
/** The facts every quick reply event carries: which reply, of which product, in which scope, and its team (`null` outside the TEAM scope). */
const cannedResponseFacts = z.strictObject({ cannedResponseId: id, productId: id, scope, teamId: id.nullable() });

/**
 * Payload contract of the canned-responses events (outbox, ADR-0021, ADR-0078 §10). Ids only, plus the scope: never the title, the shortcut, the text nor a file
 * name (golden rule 7), which a strict object refuses. Who changed it is the envelope's actor. The audit projection skips the PERSONAL ones (ADR-0078 §10).
 */
export const cannedResponsesEventSchemas = {
  'canned-responses.canned-response-created': cannedResponseFacts,
  'canned-responses.canned-response-updated': cannedResponseFacts,
  'canned-responses.canned-response-archived': cannedResponseFacts,
  'canned-responses.canned-response-restored': cannedResponseFacts,
  /** ADR-0078 §8: the definitive delete, with the actor and the id only. */
  'canned-responses.canned-response-deleted': cannedResponseFacts,
} as const;

export type CannedResponsesEventType = keyof typeof cannedResponsesEventSchemas;
