import { describe, expect, it } from 'vitest';
import { ESCALATION_NOTICE_FIELDS, escalationNoticeTooLong, MAX_ESCALATION_NOTICE_CHARACTERS, previewEscalationNotice, unknownEscalationNoticeFields } from '../escalation-notice';

const values = { 'ticket.number': 'ACM-1042', 'product.name': 'Acme', 'contact.firstName': 'Ana' };

describe('the escalation notice of a product, as its administrator writes it (ADR-0053 §2-3)', () => {
  it('offers exactly the fields the API takes: the number, the product and the first name, never the subject', () => {
    expect([...ESCALATION_NOTICE_FIELDS]).toEqual(['ticket.number', 'product.name', 'contact.firstName']);
  });

  it('previews a template with sample values in one pass, with or without a first name', () => {
    expect(previewEscalationNotice('Hola {{ contact.firstName }}: {{ticket.number}} · {{product.name}}', values)).toBe('Hola Ana: ACM-1042 · Acme');
    expect(previewEscalationNotice('Hola {{contact.firstName}}:', { ...values, 'contact.firstName': '' })).toBe('Hola :');
  });

  it('names the fields the API would refuse, the subject and the escalation among them', () => {
    expect(unknownEscalationNoticeFields('{{ticket.subject}} {{contact.firstName}} {{team.name}}')).toEqual(['ticket.subject', 'team.name']);
  });

  it('counts the limit in characters of the trimmed NFC text, as the API does', () => {
    expect(MAX_ESCALATION_NOTICE_CHARACTERS).toBe(2000);
    expect(escalationNoticeTooLong('\u{1F600}'.repeat(2000))).toBe(false);
    expect(escalationNoticeTooLong('é'.repeat(2001))).toBe(true);
  });
});
