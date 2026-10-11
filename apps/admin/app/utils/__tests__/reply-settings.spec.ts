import { describe, expect, it } from 'vitest';
import { previewSignature, SIGNATURE_FIELDS, unknownSignatureFields } from '../reply-settings';

const values = { 'agent.displayName': 'Ana Pérez', 'product.name': 'Acme', 'team.name': 'Soporte Acme', 'ticket.number': 'ACM-1042' };

describe('the signature of a product, as its administrator writes it (ADR-0048 §8)', () => {
  it('offers exactly the smart fields the API takes, never the agent e-mail', () => {
    expect([...SIGNATURE_FIELDS]).toEqual(['agent.displayName', 'product.name', 'team.name', 'ticket.number']);
  });

  it('previews a template with sample values, wherever and however each field is written', () => {
    expect(previewSignature('{{agent.displayName}}\n{{ team.name }} · {{product.name}} · {{ticket.number}}', values)).toBe('Ana Pérez\nSoporte Acme · Acme · ACM-1042');
  });

  it('leaves a field the API does not know as it was written, and names it so the screen can say so before saving', () => {
    expect(previewSignature('Hi {{agent.email}}', values)).toBe('Hi {{agent.email}}');
    expect(unknownSignatureFields('{{agent.email}} {{ team.name }} {{customer.name}}')).toEqual(['agent.email', 'customer.name']);
    expect(unknownSignatureFields('{{agent.displayName}}')).toEqual([]);
  });
});
