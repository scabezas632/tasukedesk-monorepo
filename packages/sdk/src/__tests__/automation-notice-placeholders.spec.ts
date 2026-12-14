import { describe, expect, it } from 'vitest';
import { automationCustomFieldPlaceholderOf, automationNoticePlaceholdersFor } from '../index.js';

describe('automationNoticePlaceholdersFor', () => {
  it('offers the subject only to a rule that runs on a new ticket', () => {
    expect(automationNoticePlaceholdersFor('TICKET_CREATED')).toEqual(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink', 'ticket.subject']);
    expect(automationNoticePlaceholdersFor('CUSTOMER_REPLIED')).toEqual(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink']);
    expect(automationNoticePlaceholdersFor('TICKET_CREATED_BY_MOVE')).toEqual(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink', 'ticket.previousNumber']);
    expect(automationNoticePlaceholdersFor('TICKET_CREATED_BY_SPLIT_TO_PRODUCT')).toEqual(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink', 'ticket.previousNumber']);
    expect(automationNoticePlaceholdersFor(undefined)).toEqual(['ticket.number', 'product.name', 'contact.firstName', 'ticket.missingFields', 'ticket.missingFieldsLink']);
  });
});

describe('automationCustomFieldPlaceholderOf (ADR-0118 §13)', () => {
  it('names a custom field by its key', () => {
    expect(automationCustomFieldPlaceholderOf('project')).toBe('ticket.fields.project');
  });
});
