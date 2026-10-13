import { describe, expect, it } from 'vitest';
import { ACKNOWLEDGEMENT_FIELDS, acknowledgementTooLong, MAX_ACKNOWLEDGEMENT_CHARACTERS, previewAcknowledgement, sampleSubject, unknownAcknowledgementFields } from '../acknowledgement';
import { insertField } from '../template-fields';

const values = { 'ticket.number': 'ACM-1042', 'ticket.subject': 'Mi pedido no llegó', 'product.name': 'Acme' };

describe('the acknowledgement of a product, as its administrator writes it (ADR-0050 §2-3)', () => {
  it('offers exactly the fields the API takes: the number, the subject and the product, never the message', () => {
    expect([...ACKNOWLEDGEMENT_FIELDS]).toEqual(['ticket.number', 'ticket.subject', 'product.name']);
  });

  it('previews a template with sample values in one pass, however each field is written', () => {
    expect(previewAcknowledgement('Ticket {{ticket.number}}: «{{ ticket.subject }}» · {{product.name}}', values)).toBe('Ticket ACM-1042: «Mi pedido no llegó» · Acme');
    expect(previewAcknowledgement('{{ticket.subject}}', { ...values, 'ticket.subject': '{{product.name}}' })).toBe('{{product.name}}');
  });

  it('names the fields the API would refuse, the body of a message among them', () => {
    expect(unknownAcknowledgementFields('{{message.body}} {{ticket.number}} {{agent.displayName}}')).toEqual(['message.body', 'agent.displayName']);
    expect(unknownAcknowledgementFields('{{ ticket.subject }}')).toEqual([]);
  });

  it('counts the limit in characters of the trimmed NFC text, as the API does', () => {
    expect(MAX_ACKNOWLEDGEMENT_CHARACTERS).toBe(2000);
    expect(acknowledgementTooLong('\u{1F600}'.repeat(2000))).toBe(false);
    expect(acknowledgementTooLong(`  ${'é'.repeat(2000)}  `)).toBe(false);
    expect(acknowledgementTooLong('x'.repeat(2001))).toBe(true);
    expect(acknowledgementTooLong('\u{1F600}'.repeat(2001))).toBe(true);
    expect(acknowledgementTooLong('e\u0301'.repeat(2001))).toBe(true);
  });

  it('inserts a field where the cursor is, so nobody has to type the braces', () => {
    expect(insertField('Hola  gracias', 'ticket.number', 5)).toEqual({ text: 'Hola {{ticket.number}} gracias', caret: 22 });
    expect(insertField('Hola', 'product.name', undefined)).toEqual({ text: 'Hola{{product.name}}', caret: 20 });
  });

  it('shows the subject as the customer will read it: one line, at most 120 characters', () => {
    expect(sampleSubject('Mi pedido\nno llegó')).toBe('Mi pedido no llegó');
    expect([...sampleSubject('a'.repeat(300))]).toHaveLength(120);
    expect([...sampleSubject('\u{1F600}'.repeat(300))]).toHaveLength(120);
    expect(sampleSubject('e\u0301'.repeat(300))).toBe('\u00e9'.repeat(120));
  });
});
