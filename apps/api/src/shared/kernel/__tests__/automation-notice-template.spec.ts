import { readFileSync } from 'node:fs';
import { automationNoticePlaceholdersFor } from '@tasuke/contracts/automation-notice-placeholders';
import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_NOTICE_FIELDS,
  AUTOMATION_NOTICE_FIELDS_AT_CREATION,
  AUTOMATION_NOTICE_FIELDS_ON_PRODUCT_CHANGE,
  MAX_AUTOMATION_NOTICE_LENGTH,
  customFieldPlaceholderKeysOf,
  namesMissingFields,
  namesMissingFieldsLink,
  parseAutomationNoticeTemplate,
  renderAutomationNotice,
  renderCustomFieldPlaceholders,
  withCustomFieldPlaceholders,
} from '../automation-notice-template.js';

describe('the customer notice template of an automation rule (ADR-0085 §3, §6)', () => {
  it('allows the ticket number, the product name and the first name of the contact, and the subject only when the ticket was just created', () => {
    expect([...AUTOMATION_NOTICE_FIELDS].sort()).toEqual(['contact.firstName', 'product.name', 'ticket.missingFields', 'ticket.missingFieldsLink', 'ticket.number']);
    expect([...AUTOMATION_NOTICE_FIELDS_AT_CREATION].sort()).toEqual(['contact.firstName', 'product.name', 'ticket.missingFields', 'ticket.missingFieldsLink', 'ticket.number', 'ticket.subject']);
  });

  // ADR-0095 sections 6 and 10: the number of the ticket the customer wrote in, on a ticket a move or a split into another product opened.
  it('allows the previous ticket number only on a ticket opened by a move or a split into another product, and renders it', () => {
    expect([...AUTOMATION_NOTICE_FIELDS_ON_PRODUCT_CHANGE]).toEqual(automationNoticePlaceholdersFor('TICKET_CREATED_BY_MOVE'));
    expect([...AUTOMATION_NOTICE_FIELDS_ON_PRODUCT_CHANGE].sort()).toEqual(['contact.firstName', 'product.name', 'ticket.missingFields', 'ticket.missingFieldsLink', 'ticket.number', 'ticket.previousNumber']);
    expect(parseAutomationNoticeTemplate('{{ticket.previousNumber}}', AUTOMATION_NOTICE_FIELDS).unwrapErr()).toBe('UNKNOWN_FIELD');
    expect(parseAutomationNoticeTemplate('{{ticket.previousNumber}}', AUTOMATION_NOTICE_FIELDS_AT_CREATION).unwrapErr()).toBe('UNKNOWN_FIELD');
    const values = { ticketNumber: 'IBU-1', productName: 'iBuilder', contactFirstName: 'Jane', ticketSubject: 'x', previousTicketNumber: 'ABC-77' };
    expect(renderAutomationNotice('{{ticket.previousNumber}} → {{ticket.number}}', values)).toBe('ABC-77 → IBU-1');
  });

  // ADR-0145 §2: the list of the required fields the ticket misses, written when the notice leaves.
  it('renders the list of missing fields in one pass, and tells the templates that name it', () => {
    const values = { ticketNumber: 'IBU-1', productName: 'iBuilder', contactFirstName: 'Jane', ticketSubject: 'x', previousTicketNumber: '' };
    expect(renderAutomationNotice('Nos falta:\n{{ ticket.missingFields }}', { ...values, missingFields: '- Factura {{ticket.number}}\n- Obra' })).toBe('Nos falta:\n- Factura {{ticket.number}}\n- Obra');
    expect(renderAutomationNotice('Nos falta: {{ticket.missingFields}}.', values)).toBe('Nos falta: .');
    expect(namesMissingFields('Nos falta: {{ ticket.missingFields }}')).toBe(true);
    expect(namesMissingFields('Tu consulta {{ticket.number}}: ticket.missingFields')).toBe(false);
  });

  // ADR-0145 §5: the link to the page where the customer completes them, alone or next to the list.
  it('renders the link of the missing fields, and a template that names it asks for them as one that lists them', () => {
    const values = { ticketNumber: 'IBU-1', productName: 'iBuilder', contactFirstName: 'Jane', ticketSubject: 'x', previousTicketNumber: '' };
    const template = 'Complétalos aquí: {{ ticket.missingFieldsLink }}';
    expect(renderAutomationNotice(template, { ...values, missingFieldsLink: 'https://api.example.com/v1/public/field-requests/t' })).toBe('Complétalos aquí: https://api.example.com/v1/public/field-requests/t');
    expect(namesMissingFields(template)).toBe(true);
    expect(namesMissingFieldsLink(template)).toBe(true);
    expect(namesMissingFieldsLink('Nos falta: {{ticket.missingFields}}')).toBe(false);
  });

  it('takes its fields from the one list of @tasuke/contracts, never from a copy of its own', () => {
    expect([...AUTOMATION_NOTICE_FIELDS]).toEqual(automationNoticePlaceholdersFor(undefined));
    expect([...AUTOMATION_NOTICE_FIELDS_AT_CREATION]).toEqual(automationNoticePlaceholdersFor('TICKET_CREATED'));
    const kernel = readFileSync(new URL('../automation-notice-template.ts', import.meta.url), 'utf8');
    expect(kernel).toContain("from '@tasuke/contracts/automation-notice-placeholders'");
    expect(kernel).not.toMatch(/new Set\(\[\s*'/);
  });

  it('keeps a template trimmed and in NFC', () => {
    expect(parseAutomationNoticeTemplate('  Café {{ ticket.number }}  ', AUTOMATION_NOTICE_FIELDS).unwrap()).toBe('Café {{ ticket.number }}');
  });

  // ADR-0053 §2: a subject the help desk rewrote is internal, so only a notice on a ticket just created (ADR-0050 §2: the sender's own subject) may repeat it.
  it('refuses the subject outside a notice on a ticket just created', () => {
    expect(parseAutomationNoticeTemplate('Tu consulta {{ticket.subject}}', AUTOMATION_NOTICE_FIELDS).unwrapErr()).toBe('UNKNOWN_FIELD');
    expect(parseAutomationNoticeTemplate('Tu consulta {{ticket.subject}}', AUTOMATION_NOTICE_FIELDS_AT_CREATION).isOk()).toBe(true);
  });

  it.each([
    ['the body of a message', '{{message.body}}', 'UNKNOWN_FIELD'],
    ['the team of an escalation', '{{escalation.team}}', 'UNKNOWN_FIELD'],
    ['the reason of an escalation', '{{escalation.reason}}', 'UNKNOWN_FIELD'],
    ['an internal note', '{{note.text}}', 'UNKNOWN_FIELD'],
    ['the name of an agent', '{{agent.displayName}}', 'UNKNOWN_FIELD'],
    ['the customer e-mail', '{{contact.email}}', 'UNKNOWN_FIELD'],
    ['an empty field', 'Hola {{ }}', 'MALFORMED'],
    ['a brace left open', 'Hola {{ticket.number', 'MALFORMED'],
  ])('refuses %s', (_, template, problem) => {
    expect(parseAutomationNoticeTemplate(template, AUTOMATION_NOTICE_FIELDS_AT_CREATION).unwrapErr()).toBe(problem);
  });

  it('refuses an empty template: a notice says something', () => {
    expect(parseAutomationNoticeTemplate('   ', AUTOMATION_NOTICE_FIELDS).unwrapErr()).toBe('REQUIRED');
  });

  it('counts its limit in characters of the trimmed NFC text, as the acknowledgement', () => {
    expect(parseAutomationNoticeTemplate('\u{1F600}'.repeat(MAX_AUTOMATION_NOTICE_LENGTH), AUTOMATION_NOTICE_FIELDS).isOk()).toBe(true);
    expect(parseAutomationNoticeTemplate('\u{1F600}'.repeat(MAX_AUTOMATION_NOTICE_LENGTH + 1), AUTOMATION_NOTICE_FIELDS).unwrapErr()).toBe('TOO_LONG');
  });
});

describe('the custom field placeholders of a rule\'s templates (ADR-0118 §13)', () => {
  const values = { ticketNumber: 'IBU-1', productName: 'iBuilder', contactFirstName: 'Jane', ticketSubject: 'x', previousTicketNumber: '' };

  it('takes `{{ticket.fields.<key>}}` of any key that a field may have; which key the rule may name is its catalog\'s, checked by the use case', () => {
    const fields = withCustomFieldPlaceholders(AUTOMATION_NOTICE_FIELDS);
    expect(parseAutomationNoticeTemplate('Obra: {{ ticket.fields.project }} ({{ticket.number}})', fields).isOk()).toBe(true);
    expect(parseAutomationNoticeTemplate('{{ticket.fields.project}}', AUTOMATION_NOTICE_FIELDS).unwrapErr()).toBe('UNKNOWN_FIELD');
    for (const bad of ['{{ticket.fields.}}', '{{ticket.fields.1st}}', '{{ticket.fields.a-b}}', `{{ticket.fields.${'a'.repeat(41)}}}`, '{{ticket.fields}}']) {
      expect(parseAutomationNoticeTemplate(bad, fields).unwrapErr()).toBe('UNKNOWN_FIELD');
    }
  });

  it('answers the keys a text names, once each, in the order they first appear', () => {
    expect(customFieldPlaceholderKeysOf('{{ticket.fields.b}} {{ ticket.fields.a }} {{ticket.fields.b}} {{ticket.number}}')).toEqual(['b', 'a']);
    expect(customFieldPlaceholderKeysOf('Nada que llenar {{ticket.number}}')).toEqual([]);
  });

  it('fills each key with its text in one pass, an unknown or empty one with nothing, and leaves every other brace as written', () => {
    expect(renderCustomFieldPlaceholders('Obra {{ticket.fields.project}}, plan {{ ticket.fields.plan }}, {{contact.firstName}}', { project: '{{ticket.fields.plan}}', plan: 'Pro' })).toBe(
      'Obra {{ticket.fields.plan}}, plan Pro, {{contact.firstName}}',
    );
    expect(renderCustomFieldPlaceholders('[{{ticket.fields.missing}}]', {})).toBe('[]');
  });

  it('renders a notice with the field values it was given, and an empty value as nothing', () => {
    const template = 'Hola {{contact.firstName}}: obra {{ticket.fields.project}}{{ticket.fields.note}}.';
    expect(renderAutomationNotice(template, { ...values, customFields: { project: 'Las Condes' } })).toBe('Hola Jane: obra Las Condes.');
    expect(renderAutomationNotice(template, values)).toBe('Hola Jane: obra .');
    expect(renderAutomationNotice('{{ticket.fields.project}}', { ...values, contactFirstName: '{{ticket.fields.project}}', customFields: { project: '{{contact.firstName}}' } })).toBe('{{contact.firstName}}');
  });
});
