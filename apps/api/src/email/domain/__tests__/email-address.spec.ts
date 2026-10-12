import { describe, expect, it } from 'vitest';
import { mailboxAddressOf, plusTagOf, withoutPlusTag } from '../email-address.js';

describe('the address of a support mailbox (ADR-0048 §3)', () => {
  it.each([
    ['Soporte@Acme.example.com', 'soporte@acme.example.com'],
    ['  help@acme.example.com ', 'help@acme.example.com'],
    ['ayuda@ÑANDÚ.example', 'ayuda@xn--and-6ma2c.example'],
  ])('keeps %s as %s', (raw, expected) => {
    expect(mailboxAddressOf(raw)).toBe(expected);
  });

  it.each([
    ['a plus-addressed one: subaddresses are the mailbox itself', 'soporte+IBU-1@acme.example.com'],
    ['a display name', 'Soporte <soporte@acme.example.com>'],
    ['two at signs', 'a@b@acme.example.com'],
    ['no domain', 'soporte@'],
    ['an IP address', 'soporte@10.0.0.1'],
    ['blank', '   '],
  ])('refuses %s', (_, raw) => {
    expect(mailboxAddressOf(raw)).toBeUndefined();
  });
});

describe('subaddresses (ADR-0048 §3, §8)', () => {
  it('drops the tag of a recipient to compare it with the mailboxes, whatever its case', () => {
    expect(withoutPlusTag('Soporte+IBU-1042@Acme.example.com')).toBe('soporte@acme.example.com');
    expect(withoutPlusTag('soporte@acme.example.com')).toBe('soporte@acme.example.com');
    expect(withoutPlusTag('not an address')).toBeUndefined();
  });

  it('reads the tag as it was written, or nothing', () => {
    expect(plusTagOf('soporte+IBU-1042@acme.example.com')).toBe('IBU-1042');
    expect(plusTagOf('SOPORTE+ibu-1042@acme.example.com')).toBe('ibu-1042');
    expect(plusTagOf('soporte@acme.example.com')).toBeUndefined();
    expect(plusTagOf('soporte+@acme.example.com')).toBeUndefined();
  });
});
