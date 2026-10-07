import { createProductRequestSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { Product } from '../src/products/domain/product.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';

/**
 * The wire schemas of `@tasuke/contracts` cannot import the domain, so the numbers they check are written twice. This is the gate between them: each limit is the same on
 * both sides of the boundary, so a request the schema lets in is never refused by the domain for the length alone (a 422 the contract did not announce), nor does the schema
 * refuse what the domain would take. Where the wire is looser on purpose (what an issuer or a URL IS belongs to the domain), the domain's answer is pinned.
 */
describe('the limits of the products contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', reason: 'test' } });
  const text = (length: number): string => 'x'.repeat(length);
  /** Padding is spaces, a tab and a line break: none of them part of the value, which the domain trims. */
  const padded = (value: string): string => `  \t${value}\n `;

  describe('create product', () => {
    const creates = (name: string, prefix = 'BIL'): boolean => Product.create({ name, prefix }, ctx).isOk();
    const wireCreates = (name: string, prefix = 'BIL'): boolean => createProductRequestSchema.safeParse({ name, prefix }).success;

    it('name: 100 characters, and not one more, padded or not; blank is refused by both', () => {
      for (const [value, accepted, label] of [[text(100), true, '100'], [text(101), false, '101'], [padded(text(100)), true, 'padded 100'], [padded(text(101)), false, 'padded 101'], ['   ', false, 'blank']] as const) {
        expect(creates(value), `domain ${label}`).toBe(accepted);
        expect(wireCreates(value), `contract ${label}`).toBe(accepted);
      }
    });

    it('prefix: two to five capital letters, and nothing else', () => {
      for (const [value, accepted] of [['AB', true], ['ABCDE', true], ['A', false], ['ABCDEF', false], ['ab', false], ['A1', false], ['A B', false], ['ÁB', false], ['', false]] as const) {
        expect(creates('Billing', value), `domain ${value}`).toBe(accepted);
        expect(wireCreates('Billing', value), `contract ${value}`).toBe(accepted);
      }
    });

    it('prefix: the reserved one passes the wire and is the domain\'s to refuse (INVALID_PRODUCT_DATA)', () => {
      expect(wireCreates('Billing', 'TRI')).toBe(true);
      expect(creates('Billing', 'TRI')).toBe(false);
    });
  });
});
