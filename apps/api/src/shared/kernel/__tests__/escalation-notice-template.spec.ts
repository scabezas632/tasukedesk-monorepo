import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ESCALATION_NOTICE_TEMPLATES,
  ESCALATION_NOTICE_FIELDS,
  MAX_CONTACT_FIRST_NAME,
  MAX_ESCALATION_NOTICE_LENGTH,
  contactFirstNameOf,
  parseEscalationNoticeTemplate,
  renderEscalationNotice,
} from '../escalation-notice-template.js';

describe('the escalation notice template (ADR-0053 §2)', () => {
  it('allows only the ticket number, the product name and the first name of the contact', () => {
    expect([...ESCALATION_NOTICE_FIELDS].sort()).toEqual(['contact.firstName', 'product.name', 'ticket.number']);
  });

  it('keeps a template trimmed and in NFC, and an empty one as none', () => {
    expect(parseEscalationNoticeTemplate('  Café {{ contact.firstName }}  ').unwrap()).toBe('Café {{ contact.firstName }}');
    expect(parseEscalationNoticeTemplate('   ').unwrap()).toBeNull();
  });

  it.each([
    ['the subject of the ticket', 'Tu consulta {{ticket.subject}}', 'UNKNOWN_FIELD'],
    ['the body of a message', '{{message.body}}', 'UNKNOWN_FIELD'],
    ['the team of the escalation', 'Lo revisa {{escalation.team}}', 'UNKNOWN_FIELD'],
    ['the reason of the escalation', '{{escalation.reason}}', 'UNKNOWN_FIELD'],
    ['the name of the agent of the signature', '{{agent.displayName}}', 'UNKNOWN_FIELD'],
    ['the team of the signature', '{{team.name}}', 'UNKNOWN_FIELD'],
    ['the customer e-mail', '{{contact.email}}', 'UNKNOWN_FIELD'],
    ['an empty field', 'Hola {{ }}', 'MALFORMED'],
    ['a brace left open', 'Hola {{ticket.number', 'MALFORMED'],
  ])('refuses %s', (_, template, problem) => {
    expect(parseEscalationNoticeTemplate(template).unwrapErr()).toBe(problem);
  });

  it('counts its limit in characters of the trimmed NFC text, as the acknowledgement', () => {
    expect(parseEscalationNoticeTemplate('\u{1F600}'.repeat(MAX_ESCALATION_NOTICE_LENGTH)).isOk()).toBe(true);
    expect(parseEscalationNoticeTemplate('\u{1F600}'.repeat(MAX_ESCALATION_NOTICE_LENGTH + 1)).unwrapErr()).toBe('TOO_LONG');
  });

  it('fills the fields in one pass: a value that looks like a field is never expanded again', () => {
    const text = renderEscalationNotice('{{contact.firstName}} · {{ ticket.number }} · {{product.name}}', { ticketNumber: 'ACM-7', productName: 'Acme', contactFirstName: '{{product.name}}' });
    expect(text).toBe('{{product.name}} · ACM-7 · Acme');
  });

  it('gives the suggested texts in each language of the customer, valid and with the ticket number', () => {
    for (const template of Object.values(DEFAULT_ESCALATION_NOTICE_TEMPLATES)) {
      expect(parseEscalationNoticeTemplate(template).unwrap()).toBe(template);
      expect(template).toContain('{{ticket.number}}');
    }
    expect(Object.keys(DEFAULT_ESCALATION_NOTICE_TEMPLATES).sort()).toEqual(['en', 'es']);
    expect(DEFAULT_ESCALATION_NOTICE_TEMPLATES.es).toBe(
      'Hola {{contact.firstName}}: tu consulta {{ticket.number}} necesita la revisión de otro equipo de {{product.name}}. Seguimos a cargo y te vamos a escribir en este mismo hilo cuando tengamos novedades. No hace falta que respondas este correo.',
    );
  });
});

describe('the first name of the contact (ADR-0053 §2)', () => {
  it.each([
    ['the first word of the name', 'Ana María Pérez', 'Ana'],
    ['a name of one word', 'Jorge', 'Jorge'],
    ['a name after blanks and line breaks', '\n  Lucía\r\nGómez', 'Lucía'],
    ['no name', '', ''],
    ['only blanks', '   ', ''],
    ['no name at all', null, ''],
  ])('is %s', (_, name, expected) => {
    expect(contactFirstNameOf(name)).toBe(expected);
  });

  it(`is cut to ${MAX_CONTACT_FIRST_NAME} characters, never inside one`, () => {
    expect(contactFirstNameOf(`${'\u{1F600}'.repeat(MAX_CONTACT_FIRST_NAME + 5)} Pérez`)).toBe('\u{1F600}'.repeat(MAX_CONTACT_FIRST_NAME));
  });

  it('is never an e-mail address: a contact named by its address has no first name', () => {
    expect(contactFirstNameOf('ana@example.org')).toBe('');
  });
});
