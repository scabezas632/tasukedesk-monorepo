import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_NOTICE_CREATION_PLACEHOLDERS,
  AUTOMATION_NOTICE_PLACEHOLDERS,
  AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS,
  AUTOMATION_NOTICE_PRODUCT_CHANGE_PLACEHOLDERS,
  automationNoticePlaceholdersFor,
} from '../automation-notice-placeholders.js';

describe('the placeholders of an automation customer notice (ADR-0085 §3, golden rule 1)', () => {
  it('are the ticket number, the product name, the contact first name and the list of missing fields (ADR-0145 §2) on every trigger', () => {
    expect([...AUTOMATION_NOTICE_PLACEHOLDERS]).toEqual(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink']);
  });

  it('add the subject only when the rule runs on a new ticket', () => {
    expect([...AUTOMATION_NOTICE_CREATION_PLACEHOLDERS]).toEqual(['ticket.subject']);
    expect(automationNoticePlaceholdersFor('TICKET_CREATED')).toEqual(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink', 'ticket.subject']);
  });

  it.each([['TICKET_CREATED_BY_MOVE'], ['TICKET_CREATED_BY_SPLIT_TO_PRODUCT']])('add the previous ticket number, never the subject, on %s (ADR-0095 sections 6 and 10)', (event) => {
    expect([...AUTOMATION_NOTICE_PRODUCT_CHANGE_PLACEHOLDERS]).toEqual(['ticket.previousNumber']);
    expect([...AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS]).toEqual(['TICKET_CREATED_BY_MOVE', 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT']);
    expect(automationNoticePlaceholdersFor(event)).toEqual(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink', 'ticket.previousNumber']);
  });

  it.each([['STATUS_CHANGED'], ['CUSTOMER_REPLIED'], [undefined]])('leave the subject out for the trigger %s (an event or a time rule)', (event) => {
    expect(automationNoticePlaceholdersFor(event)).toEqual(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink']);
  });

  it('cannot be widened at runtime', () => {
    expect(Object.isFrozen(AUTOMATION_NOTICE_PLACEHOLDERS)).toBe(true);
    expect(Object.isFrozen(AUTOMATION_NOTICE_CREATION_PLACEHOLDERS)).toBe(true);
    expect(Object.isFrozen(AUTOMATION_NOTICE_PRODUCT_CHANGE_PLACEHOLDERS)).toBe(true);
    expect(Object.isFrozen(AUTOMATION_NOTICE_PRODUCT_CHANGE_EVENTS)).toBe(true);
  });

  it('live in a module that imports nothing, so the API kernel can read it without zod', () => {
    const source = readFileSync(new URL('../automation-notice-placeholders.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(|\bimport\(/);
  });
});
