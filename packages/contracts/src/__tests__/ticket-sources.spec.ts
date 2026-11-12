import { describe, expect, it } from 'vitest';
import {
  agentTicketViewSchema,
  automationConditionSchema,
  listTicketsQuerySchema,
  satisfactionSurveySourceSchema,
  ticketingEventSchemas,
  ticketListItemSchema,
  triageTicketListItemSchema,
  triageTicketViewSchema,
} from '../index.js';

const SOURCES = ['WEB', 'EMAIL', 'API', 'INTERNAL'];

// ADR-0110 §2: a ticket opened from another ticket as an internal request has the source INTERNAL. Every contract that says where a ticket came from takes it,
// so the API and the panel speak of the same four sources; Slack is still none (ADR-0033 is only a proposal).
describe('the sources of a ticket in the contracts (docs/03, ADR-0110)', () => {
  it.each([
    ['ticket-opened', ticketingEventSchemas['ticketing.ticket-opened'].shape.source.options],
    ['the agent view', agentTicketViewSchema.shape.source.options],
    ['a list row', ticketListItemSchema.shape.source.options],
    ['a triage row', triageTicketListItemSchema.shape.source.options],
    ['the triage view', triageTicketViewSchema.shape.source.options],
  ])('%s says one of the four sources, INTERNAL included', (_, options) => {
    expect([...options]).toEqual(SOURCES);
  });

  it('filters the agents list by the internal requests too', () => {
    expect(listTicketsQuerySchema.parse({ source: ['INTERNAL', 'WEB'] }).source).toEqual(['INTERNAL', 'WEB']);
    expect(listTicketsQuerySchema.safeParse({ source: 'SLACK' }).success).toBe(false);
  });

  it('lets an automation rule test the channel INTERNAL', () => {
    expect(automationConditionSchema.safeParse({ field: 'CHANNEL', operator: 'IS', value: 'INTERNAL' }).success).toBe(true);
    expect(automationConditionSchema.safeParse({ field: 'CHANNEL', operator: 'IS', value: 'SLACK' }).success).toBe(false);
  });

  // ADR-0086: a satisfaction survey goes by e-mail only, so a survey never carries an internal request.
  it('keeps INTERNAL out of the sources of a satisfaction survey', () => {
    expect(satisfactionSurveySourceSchema.safeParse('INTERNAL').success).toBe(false);
  });
});
