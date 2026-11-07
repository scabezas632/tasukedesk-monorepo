import { describe, expect, it } from 'vitest';
import { CUSTOMER_EMAIL_MARK, withoutAddresses } from '../customer-address-redaction.js';

/** ADR-0070 §6: the one replacement of the customer's exact addresses that every integration surface uses, each with its own mark. */
describe('withoutAddresses', () => {
  it('replaces the exact addresses in any letter case, and keeps any other address', () => {
    expect(withoutAddresses('ANA@Cliente.cl o soporte@acme.cl', ['ana@cliente.cl'], CUSTOMER_EMAIL_MARK)).toBe("[customer's e-mail] o soporte@acme.cl");
  });

  it('replaces the longest address first, so no piece of it stays behind', () => {
    expect(withoutAddresses('x.ana@cliente.cl', ['ana@cliente.cl', 'x.ana@cliente.cl'], '[m]')).toBe('[m]');
  });

  it('treats the address as text, never as a pattern, and ignores blank addresses', () => {
    expect(withoutAddresses('a+b@c.cl aXb@c.cl', ['a+b@c.cl', ' '], '[m]')).toBe('[m] aXb@c.cl');
    expect(withoutAddresses('nada', [], '[m]')).toBe('nada');
  });

  it('writes the mark it is given, verbatim', () => {
    expect(withoutAddresses('ana@cliente.cl', ['ana@cliente.cl'], '$& [correo del cliente]')).toBe('$& [correo del cliente]');
  });
});
