import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Product, RESERVED_PREFIX } from '../product.js';
import { InvalidCustomerIdentityError, InvalidProductDataError } from '../product.errors.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const ADMIN = '00000000-0000-7000-8000-00000000ad01';

describe('Product (ADR-0017, ADR-0018, ADR-0020)', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] },
    });
  });

  describe('create', () => {
    it('starts active and unversioned, with the trimmed name and the prefix as given', () => {
      const product = expectOk(Product.create({ name: '  iBuilder  ', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      expect(product.toSnapshot()).toEqual({ id: product.id, version: 0, name: 'iBuilder', prefix: 'IBU', active: true, customerIdentity: null, replySettings: null, signatureFiles: [], acknowledgement: null, escalationNotice: null,
      satisfactionSurvey: null, timeInStatusReport: null, widgetAppearance: null, brand: null, publicPages: null, retainedLogos: [], receivesInternalRequests: false, mcpContent: { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false }, mcpActions: { reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false }, sla: product.sla, slaTimeline: { enabledAt: ctx.now, calendarHistory: [] }, slaPolicies: product.slaPolicies });
      expect(product.sla).toMatchObject({ enabled: true, calendar: { timeZone: 'America/Santiago' } });
    });

    it('records one event with the id and the prefix, and never the name (golden rule 7)', () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      const events = product.peekEvents();
      expect(events.map((e) => [e.type, e.payload, e.productId, e.aggregateType, e.actor])).toEqual([
        ['products.product-created', { productId: product.id, prefix: 'IBU' }, product.id, 'Product', { type: 'AGENT', id: ADMIN }],
      ]);
      expect(JSON.stringify(events)).not.toContain('iBuilder');
    });

    it.each(['AB', 'ABC', 'ABCD', 'ABCDE'])('accepts the %s prefix (2 to 5 uppercase letters)', (prefix) => {
      expect(expectOk(Product.create({ name: 'P', prefix, timeZone: 'America/Santiago' }, ctx)).toSnapshot().prefix).toBe(prefix);
    });

    it.each([
      ['an empty name', { name: '   ' }, 'name'],
      ['a name over 100 characters', { name: 'x'.repeat(101) }, 'name'],
      ['a one letter prefix', { prefix: 'A' }, 'prefix'],
      ['a six letter prefix', { prefix: 'ABCDEF' }, 'prefix'],
      ['a lower case prefix', { prefix: 'ibu' }, 'prefix'],
      ['a prefix with digits', { prefix: 'IB1' }, 'prefix'],
      ['a prefix with a hyphen', { prefix: 'IB-U' }, 'prefix'],
      ['a prefix with surrounding spaces', { prefix: ' IBU ' }, 'prefix'],
      ['an empty prefix', { prefix: '' }, 'prefix'],
      ['a prefix with a trailing line break', { prefix: 'IBU\n' }, 'prefix'],
    ] as const)('rejects %s', (_, overrides, field) => {
      const error = expectErr(Product.create({ name: 'iBuilder', prefix: 'IBU', ...overrides, timeZone: 'America/Santiago' }, ctx), InvalidProductDataError);
      expect(error.field).toBe(field);
    });

    it('reserves TRI for triage tickets: no product may take it', () => {
      expect(RESERVED_PREFIX).toBe('TRI');
      expect(expectErr(Product.create({ name: 'Triage', prefix: 'TRI', timeZone: 'America/Santiago' }, ctx), InvalidProductDataError).field).toBe('prefix');
    });

    it('never echoes the rejected value in the error', () => {
      const error = expectErr(Product.create({ name: 'iBuilder', prefix: 'secret!', timeZone: 'America/Santiago' }, ctx), InvalidProductDataError);
      expect(error.message).toBe('Invalid product data: prefix');
    });
  });

  describe('delete (ADR-0115 §3)', () => {
    it('marks the product deleted once, recording the product id only', () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      product.acknowledgeEvents(product.peekEvents());
      expect(product.isDeleted).toBe(false);
      product.delete(ctx);
      product.delete(ctx);
      expect(product.isDeleted).toBe(true);
      expect(product.peekEvents().map((e) => [e.type, e.payload, e.productId, e.aggregateType, e.actor])).toEqual([
        ['products.product-deleted', { productId: product.id }, product.id, 'Product', { type: 'AGENT', id: ADMIN }],
      ]);
    });
  });

  describe('deactivate and reactivate (ADR-0115 §4)', () => {
    const aProduct = (): Product => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      product.acknowledgeEvents(product.peekEvents());
      return product;
    };

    it('deactivates a product: it opens no tickets and records the product id only, keeping its configuration', () => {
      const product = aProduct();
      const before = product.toSnapshot();
      product.deactivate(ctx);
      expect(product.active).toBe(false);
      expect(product.canOpenTickets(true)).toBe(false);
      expect(product.toSnapshot()).toEqual({ ...before, active: false });
      expect(product.peekEvents().map((e) => [e.type, e.payload, e.productId, e.aggregateType, e.actor])).toEqual([
        ['products.product-deactivated', { productId: product.id }, product.id, 'Product', { type: 'AGENT', id: ADMIN }],
      ]);
    });

    it('reactivates it as it was, recording the product id only', () => {
      const product = aProduct();
      const before = product.toSnapshot();
      product.deactivate(ctx);
      product.acknowledgeEvents(product.peekEvents());
      product.reactivate(ctx);
      expect(product.toSnapshot()).toEqual(before);
      expect(product.canOpenTickets(true)).toBe(true);
      expect(product.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.product-reactivated', { productId: product.id }]]);
    });

    it('is idempotent: deactivating an inactive product or reactivating an active one records nothing', () => {
      const product = aProduct();
      product.reactivate(ctx);
      expect(product.peekEvents()).toEqual([]);
      product.deactivate(ctx);
      product.acknowledgeEvents(product.peekEvents());
      product.deactivate(ctx);
      expect(product.peekEvents()).toEqual([]);
      expect(product.active).toBe(false);
    });
  });

  describe('rename (only the name changes; the prefix numbers every ticket and never does, ADR-0018)', () => {
    const aProduct = (): Product => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      product.acknowledgeEvents(product.peekEvents());
      return product;
    };

    it('keeps the trimmed name in one Unicode form and records the product id only, never a name (golden rule 7)', () => {
      const product = aProduct();
      expectOk(product.rename('  iBuilder Cloud\n', ctx));
      expect(product.toSnapshot()).toMatchObject({ name: 'iBuilder Cloud', prefix: 'IBU' });
      expect(product.peekEvents().map((e) => [e.type, e.payload, e.productId, e.aggregateType])).toEqual([['products.product-renamed', { productId: product.id }, product.id, 'Product']]);
      expect(JSON.stringify(product.peekEvents())).not.toMatch(/iBuilder/);
    });

    it('is idempotent: the name it already has (once trimmed and in NFC) changes nothing and records nothing', () => {
      const product = aProduct();
      expectOk(product.rename(' iBuilder ', ctx));
      expect(product.peekEvents()).toEqual([]);
    });

    it('counts a change of letter case as a rename', () => {
      const product = aProduct();
      expectOk(product.rename('IBUILDER', ctx));
      expect(product.name).toBe('IBUILDER');
      expect(product.peekEvents()).toHaveLength(1);
    });

    it.each([['blank', '   '], ['101 characters', 'x'.repeat(101)]])('refuses a %s name with the creation\'s rule, naming the field and keeping the old name', (_, name) => {
      const product = aProduct();
      expect(expectErr(product.rename(name, ctx), InvalidProductDataError).field).toBe('name');
      expect(product.name).toBe('iBuilder');
      expect(product.peekEvents()).toEqual([]);
    });
  });

  describe('canOpenTickets (ADR-0020: a product takes tickets once it has its level-1 team)', () => {
    it.each([
      [true, true, true],
      [true, false, false],
      [false, true, false],
      [false, false, false],
    ])('active=%s, has a help desk=%s gives %s', (active, hasHelpDesk, expected) => {
      const product = Product.fromSnapshot({ id: 'p', version: 1, name: 'P', prefix: 'PP', active, customerIdentity: null, replySettings: null, acknowledgement: null, escalationNotice: null });
      expect(product.canOpenTickets(hasHelpDesk)).toBe(expected);
    });
  });

  describe('configureCustomerIdentity (ADR-0023: how the product proves who its customers are)', () => {
    const identity = { issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json' };
    const created = () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx));
      product.acknowledgeEvents(product.peekEvents());
      return product;
    };

    it('stores the issuer, the key set URL and the algorithms, and records only that they were configured', () => {
      const product = created();
      expectOk(product.configureCustomerIdentity(identity, ctx));
      expect(product.toSnapshot().customerIdentity).toEqual({ ...identity, publicKeys: [], algorithms: ['RS256', 'ES256', 'EdDSA'], allowedOrigins: [] });
      expect(product.customerIdentity).toEqual({ ...identity, publicKeys: [], algorithms: ['RS256', 'ES256', 'EdDSA'], allowedOrigins: [] });
      expect(product.peekEvents().map((e) => [e.type, e.payload, e.productId, e.aggregateType])).toEqual([
        ['products.customer-identity-configured', { productId: product.id }, product.id, 'Product'],
      ]);
      expect(JSON.stringify(product.peekEvents())).not.toContain('acme.example.com');
    });

    it('replaces what was configured, recording each change', () => {
      const product = created();
      expectOk(product.configureCustomerIdentity(identity, ctx));
      expectOk(product.configureCustomerIdentity({ ...identity, jwksUri: 'https://auth.acme.example.com/rotated.json', algorithms: ['ES256'] }, ctx));
      expect(product.toSnapshot().customerIdentity).toMatchObject({ jwksUri: 'https://auth.acme.example.com/rotated.json', algorithms: ['ES256'] });
      expect(product.peekEvents()).toHaveLength(2);
    });

    it('is idempotent: the same configuration changes nothing and records nothing', () => {
      const product = created();
      expectOk(product.configureCustomerIdentity(identity, ctx));
      product.acknowledgeEvents(product.peekEvents());
      expectOk(product.configureCustomerIdentity({ ...identity, issuer: ` ${identity.issuer} `, algorithms: ['RS256', 'ES256', 'EdDSA'] }, ctx));
      expect(product.peekEvents()).toEqual([]);
    });

    it('rejects an unusable configuration, keeping the previous one and recording nothing', () => {
      const product = created();
      expectOk(product.configureCustomerIdentity(identity, ctx));
      product.acknowledgeEvents(product.peekEvents());
      expect(expectErr(product.configureCustomerIdentity({ ...identity, jwksUri: 'http://10.0.0.5/jwks.json' }, ctx), InvalidCustomerIdentityError).field).toBe('jwksUri');
      expect(product.toSnapshot().customerIdentity).toMatchObject(identity);
      expect(product.peekEvents()).toEqual([]);
    });

    // ADR-0023 "clave pública configurada" (ADR-0044): the keys instead of a key set URL, one source or the other.
    describe('with configured public keys', () => {
      const key = { kid: 'ed-1', kty: 'OKP', crv: 'Ed25519', x: Buffer.alloc(32, 9).toString('base64url') };
      const keyed = { issuer: identity.issuer, publicKeys: [key] };

      it('stores the keys and no key set URL, and records only that the identity was configured', () => {
        const product = created();
        expectOk(product.configureCustomerIdentity(keyed, ctx));
        expect(product.customerIdentity).toEqual({ issuer: identity.issuer, jwksUri: null, publicKeys: [key], algorithms: ['RS256', 'ES256', 'EdDSA'], allowedOrigins: [] });
        expect(JSON.stringify(product.peekEvents())).not.toContain(key.x);
      });

      it('moves from a key set URL to keys and back, recording each change, and records nothing for the same keys', () => {
        const product = created();
        expectOk(product.configureCustomerIdentity(identity, ctx));
        expectOk(product.configureCustomerIdentity(keyed, ctx));
        expectOk(product.configureCustomerIdentity(keyed, ctx));
        expectOk(product.configureCustomerIdentity({ ...keyed, publicKeys: [key, { ...key, kid: 'ed-2' }] }, ctx));
        expectOk(product.configureCustomerIdentity(identity, ctx));
        expect(product.peekEvents()).toHaveLength(4);
        expect(product.customerIdentity).toMatchObject({ jwksUri: identity.jwksUri, publicKeys: [] });
      });
    });

    // ADR-0044: the origins the widget may be used from are part of the configuration, audited like the rest.
    it('stores the allowed origins, records a change of them, and nothing for the same list', () => {
      const product = created();
      expectOk(product.configureCustomerIdentity({ ...identity, allowedOrigins: ['https://app.acme.example.com'] }, ctx));
      expectOk(product.configureCustomerIdentity({ ...identity, allowedOrigins: ['HTTPS://app.acme.example.com'] }, ctx));
      expectOk(product.configureCustomerIdentity({ ...identity, allowedOrigins: [] }, ctx));
      expect(product.peekEvents()).toHaveLength(2);
      expect(product.customerIdentity?.allowedOrigins).toEqual([]);
      expect(JSON.stringify(product.peekEvents())).not.toContain('app.acme');
    });

    it('is configured on an inactive product too: it is data, not an operation of the product', () => {
      const product = Product.fromSnapshot({ ...created().toSnapshot(), active: false });
      expectOk(product.configureCustomerIdentity(identity, ctx));
    });
  });

  it('rebuilds from a snapshot without recording events', () => {
    const configured = { issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json', publicKeys: [], algorithms: ['ES256'], allowedOrigins: [] };
    const product = Product.fromSnapshot({ id: 'p-1', version: 3, name: 'P', prefix: 'PP', active: true, customerIdentity: configured, replySettings: null });
    expect(product.toSnapshot()).toEqual({ id: 'p-1', version: 3, name: 'P', prefix: 'PP', active: true, customerIdentity: configured, replySettings: null, signatureFiles: [], acknowledgement: null, escalationNotice: null,
      satisfactionSurvey: null, timeInStatusReport: null, widgetAppearance: null, brand: null, publicPages: null, retainedLogos: [], receivesInternalRequests: false, mcpContent: { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false }, mcpActions: { reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false }, sla: null, slaTimeline: null, slaPolicies: null });
    expect(product.peekEvents()).toEqual([]);
  });
});
