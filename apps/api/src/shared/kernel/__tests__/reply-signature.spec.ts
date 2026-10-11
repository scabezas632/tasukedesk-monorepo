import { describe, expect, it } from 'vitest';
import { MAX_SIGNATURE_LENGTH, parseSignatureTemplate, renderSignature, SIGNATURE_FIELDS } from '../reply-signature.js';

const values = { agentDisplayName: 'Ada Lovelace', productName: 'Acme Billing', teamName: 'Soporte Acme', ticketNumber: 'IBU-1042' };

describe('reply signature template (ADR-0048 §8: one per product, smart fields only)', () => {
  it('knows exactly four smart fields, and never the agent e-mail', () => {
    expect([...SIGNATURE_FIELDS].sort()).toEqual(['agent.displayName', 'product.name', 'team.name', 'ticket.number']);
  });

  it('accepts plain text with the smart fields, normalized to NFC with its edges trimmed', () => {
    expect(parseSignatureTemplate('  {{agent.displayName}}\n{{ team.name }} · {{product.name}}\nTicket {{ticket.number}}  ').unwrap()).toBe(
      '{{agent.displayName}}\n{{ team.name }} · {{product.name}}\nTicket {{ticket.number}}',
    );
    expect(parseSignatureTemplate('Café').unwrap()).toBe('Café');
  });

  it.each([
    ['an unknown field', 'Hi {{agent.email}}', 'UNKNOWN_FIELD'],
    ['a field of an unknown object', '{{customer.name}}', 'UNKNOWN_FIELD'],
    ['an unclosed field', 'Hi {{agent.displayName', 'MALFORMED'],
    ['a stray closing', 'Hi agent.displayName}}', 'MALFORMED'],
    ['an empty field', 'Hi {{ }}', 'MALFORMED'],
    ['a NUL', 'a\u0000b', 'MALFORMED'],
    ['a text that is too long', 'x'.repeat(MAX_SIGNATURE_LENGTH + 1), 'TOO_LONG'],
  ])('refuses %s', (_, template, reason) => {
    const parsed = parseSignatureTemplate(template);
    expect(parsed.isErr()).toBe(true);
    expect(parsed.unwrapErr()).toBe(reason);
  });

  it('treats an empty template as no signature', () => {
    expect(parseSignatureTemplate('   ').unwrap()).toBeNull();
  });

  it('renders every smart field, wherever and however often it appears', () => {
    expect(renderSignature('{{agent.displayName}} ({{ agent.displayName }})\n{{team.name}} · {{product.name}} · {{ticket.number}}', values)).toBe(
      'Ada Lovelace (Ada Lovelace)\nSoporte Acme · Acme Billing · IBU-1042',
    );
  });

  it('renders a value as text: a value that looks like a field is not expanded again', () => {
    expect(renderSignature('{{agent.displayName}}', { ...values, agentDisplayName: '{{ticket.number}}' })).toBe('{{ticket.number}}');
  });
});
