import { z } from 'zod';

const id = z.uuid();
/** The facts every event of a rule carries: which rule, of which product. */
const ruleFacts = z.strictObject({ ruleId: id, productId: id });

/**
 * Payload contract of the automations events (outbox, ADR-0021, ADR-0085 §7). Ids only: never the name of a rule, the text of a note, a notice to agents
 * or the template of a customer notice (golden rule 7), which a strict object refuses. Who changed it is the envelope's actor.
 */
export const automationsEventSchemas = {
  'automations.rule-created': ruleFacts,
  'automations.rule-updated': ruleFacts,
  'automations.rule-enabled': ruleFacts,
  'automations.rule-disabled': ruleFacts,
  'automations.rule-deleted': ruleFacts,
  /** The order of the product's rules changed, as a whole (ADR-0085 §4, §7). */
  'automations.rules-reordered': z.strictObject({ productId: id }),
  /**
   * ADR-0085 §4: the rules made the limit of automatic changes to a ticket (100); they change its fields and notes no more and the panel flags it. Once per
   * ticket; `ruleId` is the rule whose change reached it. The actor is that rule's.
   */
  'automations.ticket-limit-reached': z.strictObject({ ticketId: id, productId: id, ruleId: id }),
} as const;

export type AutomationsEventType = keyof typeof automationsEventSchemas;
