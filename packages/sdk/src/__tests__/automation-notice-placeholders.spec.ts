import { describe, expect, it } from 'vitest';
import { automationNoticePlaceholdersFor } from '../index.js';

describe('automationNoticePlaceholdersFor', () => {
  it('offers the subject only to a rule that runs on a new ticket', () => {
    expect(automationNoticePlaceholdersFor('TICKET_CREATED')).toEqual(['ticket.number', 'product.name', 'contact.firstName', 'ticket.subject']);
    expect(automationNoticePlaceholdersFor('CUSTOMER_REPLIED')).toEqual(['ticket.number', 'product.name', 'contact.firstName']);
    expect(automationNoticePlaceholdersFor(undefined)).toEqual(['ticket.number', 'product.name', 'contact.firstName']);
  });
});
