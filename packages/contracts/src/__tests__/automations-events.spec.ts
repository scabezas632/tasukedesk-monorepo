import { describe, expect, it } from 'vitest';
import { automationsEventSchemas } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const RULE = '00000000-0000-7000-8000-0000000000bb';
const TICKET = '00000000-0000-7000-8000-0000000000cc';

/** A well-formed payload of each automations event (ADR-0085 §7: ids only). */
const valid = {
  'automations.rule-created': { ruleId: RULE, productId: PRODUCT },
  'automations.rule-updated': { ruleId: RULE, productId: PRODUCT },
  'automations.rule-enabled': { ruleId: RULE, productId: PRODUCT },
  'automations.rule-disabled': { ruleId: RULE, productId: PRODUCT },
  'automations.rule-deleted': { ruleId: RULE, productId: PRODUCT },
  'automations.rules-reordered': { productId: PRODUCT },
  'automations.ticket-limit-reached': { ticketId: TICKET, productId: PRODUCT, ruleId: RULE },
} as const;
type AutomationsEvent = keyof typeof valid;
const types = Object.keys(valid) as AutomationsEvent[];

describe('automationsEventSchemas (outbox payload contracts, ADR-0021)', () => {
  it('declares exactly the events the automations context records', () => {
    expect(Object.keys(automationsEventSchemas).sort()).toEqual([...types].sort());
  });

  it.each(types)('accepts a well-formed %s', (type) => {
    expect(automationsEventSchemas[type].safeParse(valid[type]).success).toBe(true);
  });

  // Strict on purpose (golden rule 7): the name of a rule, a note or a template is free text and refuses the event instead of leaking.
  it.each(types)('refuses a %s that carries a key it does not declare, such as a name or a template', (type) => {
    expect(automationsEventSchemas[type].safeParse({ ...valid[type], name: 'Cerrar resueltos' }).success).toBe(false);
    expect(automationsEventSchemas[type].safeParse({ ...valid[type], template: 'Hola {{contact.firstName}}' }).success).toBe(false);
  });

  it.each(types)('refuses a %s with a missing key or an id that is not a UUID', (type) => {
    expect(automationsEventSchemas[type].safeParse({}).success).toBe(false);
    expect(automationsEventSchemas[type].safeParse({ ...valid[type], productId: 'portal' }).success).toBe(false);
  });
});
