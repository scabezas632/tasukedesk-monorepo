import { configureAcknowledgementRequestSchema, configureCustomerIdentityRequestSchema, configureReplySettingsRequestSchema, configureEscalationNoticeRequestSchema, createProductRequestSchema, renameProductRequestSchema, MAX_ACKNOWLEDGEMENT_LENGTH, MAX_ESCALATION_NOTICE_LENGTH, MAX_SIGNATURE_LENGTH, MAX_SLA_LEVEL_ROWS, MAX_SLA_TARGET_MINUTES } from '@tasuke/contracts';
import { MAX_LEVEL_TARGET_ROWS, MAX_SLA_TARGET_MINUTES as DOMAIN_MAX_SLA_TARGET_MINUTES } from '../src/products/domain/product-sla.js';
import { MAX_ACKNOWLEDGEMENT_LENGTH as DOMAIN_MAX_ACKNOWLEDGEMENT_LENGTH, parseAcknowledgementTemplate } from '../src/shared/kernel/acknowledgement-template.js';
import { MAX_ESCALATION_NOTICE_LENGTH as DOMAIN_MAX_ESCALATION_NOTICE_LENGTH, parseEscalationNoticeTemplate } from '../src/shared/kernel/escalation-notice-template.js';
import { MAX_SIGNATURE_LENGTH as DOMAIN_MAX_SIGNATURE_LENGTH, parseSignatureTemplate } from '../src/shared/kernel/reply-signature.js';
import { MAX_UNDO_WINDOW_SECONDS } from '../src/shared/kernel/reply-settings.js';
import { describe, expect, it } from 'vitest';
import { CUSTOMER_TOKEN_ALGORITHMS, parseCustomerIdentity } from '../src/products/domain/customer-identity.js';
import { Product } from '../src/products/domain/product.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/**
 * The wire schemas of `@tasuke/contracts` cannot import the domain, so the numbers they check are written twice. This is the gate between them: each limit is the same on
 * both sides of the boundary, so a request the schema lets in is never refused by the domain for the length alone (a 422 the contract did not announce), nor does the schema
 * refuse what the domain would take. Where the wire is looser on purpose (what an issuer or a URL IS belongs to the domain), the domain's answer is pinned.
 */
describe('the limits of the products contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const text = (length: number): string => 'x'.repeat(length);
  /** Padding is spaces, a tab and a line break: none of them part of the value, which the domain trims. */
  const padded = (value: string): string => `  \t${value}\n `;

  describe('create product', () => {
    const creates = (name: string, prefix = 'BIL'): boolean => Product.create({ name, prefix, timeZone: 'America/Santiago' }, ctx).isOk();
    const wireCreates = (name: string, prefix = 'BIL'): boolean => createProductRequestSchema.safeParse({ name, prefix, timeZone: 'America/Santiago' }).success;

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

  describe('rename product', () => {
    const renames = (name: string): boolean => Product.create({ name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago' }, ctx).unwrap().rename(name, ctx).isOk();

    it('name: the limits of the creation, padded or not; blank is refused by both', () => {
      for (const [value, accepted, label] of [[text(100), true, '100'], [text(101), false, '101'], [padded(text(100)), true, 'padded 100'], [padded(text(101)), false, 'padded 101'], ['   ', false, 'blank']] as const) {
        expect(renames(value), `domain ${label}`).toBe(accepted);
        expect(renameProductRequestSchema.safeParse({ name: value }).success, `contract ${label}`).toBe(accepted);
      }
    });
  });

  describe('customer identity', () => {
    const identity = { issuer: 'https://login.billing.example', jwksUri: 'https://keys.billing.example/jwks.json' };
    const parses = (change: Record<string, unknown>): boolean => parseCustomerIdentity({ ...identity, ...change }).isOk();
    const wire = (change: Record<string, unknown>): boolean => configureCustomerIdentityRequestSchema.safeParse({ ...identity, ...change }).success;

    it('issuer: 255 characters, and not one more; blank is refused by both', () => {
      for (const [value, accepted, label] of [[text(255), true, '255'], [text(256), false, '256'], ['', false, 'blank']] as const) {
        expect(parses({ issuer: value }), `domain ${label}`).toBe(accepted);
        expect(wire({ issuer: value }), `contract ${label}`).toBe(accepted);
      }
    });

    it('key set URL: 2048 characters, and not one more', () => {
      const url = (length: number): string => `https://keys.billing.example/${text(length - 'https://keys.billing.example/'.length)}`;
      for (const [value, accepted, label] of [[url(2048), true, '2048'], [url(2049), false, '2049']] as const) {
        expect(parses({ jwksUri: value }), `domain ${label}`).toBe(accepted);
        expect(wire({ jwksUri: value }), `contract ${label}`).toBe(accepted);
      }
    });

    it('key set URL: the wire bounds the text and the domain decides what a URL may name (https, a public name, nothing inside)', () => {
      for (const value of ['http://keys.billing.example/jwks', 'https://127.0.0.1/jwks', 'https://localhost/jwks', 'not a url']) {
        expect(wire({ jwksUri: value }), `contract ${value}`).toBe(true);
        expect(parses({ jwksUri: value }), `domain ${value}`).toBe(false);
      }
    });

    it('algorithms: the closed catalog is the domain\'s: every one the wire names is allowed, and the domain allows no other', () => {
      const wireCatalog = ['RS256', 'ES256', 'EdDSA', 'HS256', 'none', 'PS256'].filter((algorithm) => wire({ algorithms: [algorithm] }));
      expect(wireCatalog.sort()).toEqual([...CUSTOMER_TOKEN_ALGORITHMS].sort());
      for (const algorithm of CUSTOMER_TOKEN_ALGORITHMS) expect(parses({ algorithms: [algorithm] }), algorithm).toBe(true);
    });
  });
});

describe('the limits of the reply settings contract are the limits of the domain (ADR-0048 §8)', () => {
  const valid = { undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', signature: null, customerLanguage: 'es' };

  it('bounds the signature and the undo window where the domain does', () => {
    expect(MAX_SIGNATURE_LENGTH).toBe(DOMAIN_MAX_SIGNATURE_LENGTH);
    expect(configureReplySettingsRequestSchema.safeParse({ ...valid, signature: 'x'.repeat(MAX_SIGNATURE_LENGTH) }).success).toBe(true);
    expect(configureReplySettingsRequestSchema.safeParse({ ...valid, signature: 'x'.repeat(MAX_SIGNATURE_LENGTH + 1) }).success).toBe(false);
    expect(configureReplySettingsRequestSchema.safeParse({ ...valid, undoWindowSeconds: MAX_UNDO_WINDOW_SECONDS }).success).toBe(true);
    expect(configureReplySettingsRequestSchema.safeParse({ ...valid, undoWindowSeconds: MAX_UNDO_WINDOW_SECONDS + 1 }).success).toBe(false);
  });

  // The unit is the one of the domain (`characterCount` of the trimmed NFC text, the code points): the wire never refuses what the domain keeps.
  it.each([
    ['characters outside the BMP (two UTF-16 units each)', '\u{1F600}'.repeat(MAX_SIGNATURE_LENGTH), true],
    ['accents typed as two code points that compose', 'e\u0301'.repeat(MAX_SIGNATURE_LENGTH), true],
    ['spaces around a signature at the limit', `  ${'x'.repeat(MAX_SIGNATURE_LENGTH)}  `, true],
    ['one character more, however it is typed', 'e\u0301'.repeat(MAX_SIGNATURE_LENGTH + 1), false],
  ])('measures %s as the domain does', (_, signature, accepted) => {
    expect(configureReplySettingsRequestSchema.safeParse({ ...valid, signature }).success, 'contract').toBe(accepted);
    expect(parseSignatureTemplate(signature).isOk(), 'domain').toBe(accepted);
  });
});

describe('the limits of the acknowledgement contract are the limits of the domain (ADR-0050 §2)', () => {
  // The unit is the one of the domain (`characterCount` of the trimmed NFC text): the wire never refuses what the domain keeps, nor keeps what it refuses.
  it.each([
    ['a text at the limit', 'x'.repeat(MAX_ACKNOWLEDGEMENT_LENGTH), true],
    ['characters outside the BMP (two UTF-16 units each)', '\u{1F600}'.repeat(MAX_ACKNOWLEDGEMENT_LENGTH), true],
    ['accents typed as two code points that compose', 'e\u0301'.repeat(MAX_ACKNOWLEDGEMENT_LENGTH), true],
    ['spaces around a text at the limit', `  ${'\u{1F600}'.repeat(MAX_ACKNOWLEDGEMENT_LENGTH)}  `, true],
    ['one character more, however it is typed', 'e\u0301'.repeat(MAX_ACKNOWLEDGEMENT_LENGTH + 1), false],
    ['one character more outside the BMP', '\u{1F600}'.repeat(MAX_ACKNOWLEDGEMENT_LENGTH + 1), false],
  ])('measures %s as the domain does', (_, template, accepted) => {
    expect(MAX_ACKNOWLEDGEMENT_LENGTH).toBe(DOMAIN_MAX_ACKNOWLEDGEMENT_LENGTH);
    expect(configureAcknowledgementRequestSchema.safeParse({ enabled: false, template }).success, 'contract').toBe(accepted);
    expect(parseAcknowledgementTemplate(template).isOk(), 'domain').toBe(accepted);
  });
});

describe('the limits of the escalation notice contract are the limits of the domain (ADR-0053 §2)', () => {
  // The unit is the one of the domain (`characterCount` of the trimmed NFC text): the wire never refuses what the domain keeps, nor keeps what it refuses.
  it.each([
    ['a text at the limit', 'x'.repeat(MAX_ESCALATION_NOTICE_LENGTH), true],
    ['characters outside the BMP (two UTF-16 units each)', '\u{1F600}'.repeat(MAX_ESCALATION_NOTICE_LENGTH), true],
    ['accents typed as two code points that compose', 'e\u0301'.repeat(MAX_ESCALATION_NOTICE_LENGTH), true],
    ['spaces around a text at the limit', `  ${'\u{1F600}'.repeat(MAX_ESCALATION_NOTICE_LENGTH)}  `, true],
    ['one character more, however it is typed', 'e\u0301'.repeat(MAX_ESCALATION_NOTICE_LENGTH + 1), false],
    ['one character more outside the BMP', '\u{1F600}'.repeat(MAX_ESCALATION_NOTICE_LENGTH + 1), false],
  ])('measures %s as the domain does', (_, template, accepted) => {
    expect(MAX_ESCALATION_NOTICE_LENGTH).toBe(DOMAIN_MAX_ESCALATION_NOTICE_LENGTH);
    expect(configureEscalationNoticeRequestSchema.safeParse({ enabled: false, template }).success, 'contract').toBe(accepted);
    expect(parseEscalationNoticeTemplate(template).isOk(), 'domain').toBe(accepted);
  });
});

describe('the limits of the SLA contract are the limits of the domain (ADR-0058 §8)', () => {
  it('bounds a target and the level rows where the domain does, so the wire never keeps what the domain refuses', () => {
    expect(MAX_SLA_TARGET_MINUTES).toBe(DOMAIN_MAX_SLA_TARGET_MINUTES);
    expect(MAX_SLA_LEVEL_ROWS).toBe(MAX_LEVEL_TARGET_ROWS);
  });
});
