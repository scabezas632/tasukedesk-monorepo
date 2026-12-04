import { describe, expect, it } from 'vitest';
import { copyOfReply } from '../reply-copy.js';

// ADR-0141 §3: the copy an e-mail reply leaves with.
describe('copyOfReply', () => {
  it('caps the copy at the room it is given', () => {
    const current = Array.from({ length: 48 }, (_, index) => `p${String(index)}@acme.example.com`);
    expect(copyOfReply(current, { add: ['x@acme.example.com', 'y@acme.example.com'], remove: [] }, 'ana@acme.example.com', 49)).toHaveLength(49);
  });

  it('leaves the copy as it was for an address the reply both adds and removes', () => {
    const change = { add: ['Boss@acme.example.com', 'vendor@supplier.example.com'], remove: ['boss@acme.example.com', 'VENDOR@supplier.example.com'] };
    expect(copyOfReply(['boss@acme.example.com', 'it@acme.example.com'], change, 'ana@acme.example.com')).toEqual(['boss@acme.example.com', 'it@acme.example.com']);
  });
});
