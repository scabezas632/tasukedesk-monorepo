import { describe, expect, it } from 'vitest';
import {
  ACKNOWLEDGEMENT_FIELDS,
  DEFAULT_ACKNOWLEDGEMENT_TEMPLATES,
  MAX_ACKNOWLEDGEMENT_LENGTH,
  acknowledgementSubjectOf,
  parseAcknowledgementTemplate,
  renderAcknowledgement,
} from '../acknowledgement-template.js';

describe('the acknowledgement template (ADR-0050 §2)', () => {
  it('allows only the number, the subject of the ticket and the name of the product', () => {
    expect([...ACKNOWLEDGEMENT_FIELDS].sort()).toEqual(['product.name', 'ticket.number', 'ticket.subject']);
  });

  it('keeps a template trimmed and in NFC, and an empty one as none', () => {
    expect(parseAcknowledgementTemplate('  Café {{ ticket.number }}  ').unwrap()).toBe('Café {{ ticket.number }}');
    expect(parseAcknowledgementTemplate('   ').unwrap()).toBeNull();
  });

  it.each([
    ['the body of a message', 'Escribiste: {{message.body}}', 'UNKNOWN_FIELD'],
    ['the name of the agent', '{{agent.displayName}}', 'UNKNOWN_FIELD'],
    ['the customer e-mail', '{{contact.email}}', 'UNKNOWN_FIELD'],
    ['an empty field', 'Hola {{ }}', 'MALFORMED'],
    ['a brace left open', 'Hola {{ticket.number', 'MALFORMED'],
    ['a NUL', 'Hola\u0000', 'MALFORMED'],
  ])('refuses %s', (_, template, problem) => {
    expect(parseAcknowledgementTemplate(template).unwrapErr()).toBe(problem);
  });

  it('counts its limit in characters', () => {
    expect(parseAcknowledgementTemplate('😀'.repeat(MAX_ACKNOWLEDGEMENT_LENGTH)).isOk()).toBe(true);
    expect(parseAcknowledgementTemplate('😀'.repeat(MAX_ACKNOWLEDGEMENT_LENGTH + 1)).unwrapErr()).toBe('TOO_LONG');
  });

  it('fills the fields in one pass: a value that looks like a field is never expanded again', () => {
    const text = renderAcknowledgement('{{ticket.number}} · {{ ticket.subject }} · {{product.name}}', { ticketNumber: 'ACM-7', ticketSubject: '{{product.name}}', productName: 'Acme' });
    expect(text).toBe('ACM-7 · {{product.name}} · Acme');
  });

  it('gives the default texts in each language of the customer, with the ticket number and only allowed fields', () => {
    for (const template of Object.values(DEFAULT_ACKNOWLEDGEMENT_TEMPLATES)) {
      expect(parseAcknowledgementTemplate(template).unwrap()).toBe(template);
      expect(template).toContain('{{ticket.number}}');
    }
    expect(Object.keys(DEFAULT_ACKNOWLEDGEMENT_TEMPLATES).sort()).toEqual(['en', 'es']);
  });
});

describe('the subject an acknowledgement repeats (ADR-0050 §2)', () => {
  it('is one line: line breaks and control characters become one space', () => {
    expect(acknowledgementSubjectOf('Mi pedido\r\nBcc: otro@example.org\u0007 ya')).toBe('Mi pedido Bcc: otro@example.org ya');
  });

  it('is cut to 120 characters, never inside a character', () => {
    expect([...acknowledgementSubjectOf('😀'.repeat(200))]).toHaveLength(120);
    expect(acknowledgementSubjectOf('a'.repeat(120))).toHaveLength(120);
  });

  it('is empty for a ticket without subject', () => {
    expect(acknowledgementSubjectOf(null)).toBe('');
  });
});
