import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product } from '../product.js';
import type { ProductSnapshot } from '../product.js';
import { InvalidAcknowledgementSettingsError } from '../product.errors.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships: [], teamIds: [] },
});
const product = (): Product => {
  const created = expectOk(Product.create({ name: 'Acme', prefix: 'ACM', timeZone: 'America/Santiago' }, ctx));
  created.acknowledgeEvents(created.peekEvents());
  return created;
};

describe('the acknowledgement of a product (ADR-0050 §1-3)', () => {
  it('is off by default, with no template', () => {
    expect(product().acknowledgement).toEqual({ enabled: false, template: null });
    expect(product().toSnapshot().acknowledgement).toBeNull();
  });

  it('keeps what a PRODUCT_ADMIN configures and records that it changed, never the text', () => {
    const p = product();
    expectOk(p.configureAcknowledgement({ enabled: true, template: '  Ticket {{ticket.number}}  ' }, ctx));

    expect(p.acknowledgement).toEqual({ enabled: true, template: 'Ticket {{ticket.number}}' });
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.acknowledgement-configured', { productId: p.id }]]);
  });

  it('cannot be turned on without a valid template saved', () => {
    const p = product();
    const refused = expectErr(p.configureAcknowledgement({ enabled: true, template: '   ' }, ctx), InvalidAcknowledgementSettingsError);
    expect([refused.field, refused.reason]).toEqual(['template', 'REQUIRED']);
    expect(p.peekEvents()).toEqual([]);
  });

  it('may keep a template while it is off', () => {
    const p = product();
    expectOk(p.configureAcknowledgement({ enabled: false, template: 'Ticket {{ticket.number}}' }, ctx));
    expect(p.acknowledgement).toEqual({ enabled: false, template: 'Ticket {{ticket.number}}' });
  });

  it.each([
    ['a field outside the allowed ones', '{{message.body}}', 'UNKNOWN_FIELD'],
    ['a malformed field', 'Hola {{ticket.number', 'MALFORMED'],
    ['a text over 2,000 characters', 'a'.repeat(2001), 'TOO_LONG'],
  ])('refuses %s, changing nothing', (_, template, reason) => {
    const p = product();
    const refused = expectErr(p.configureAcknowledgement({ enabled: false, template }, ctx), InvalidAcknowledgementSettingsError);
    expect([refused.field, refused.reason]).toEqual(['template', reason]);
    expect(p.acknowledgement).toEqual({ enabled: false, template: null });
  });

  it('records nothing when the same configuration is saved again', () => {
    const p = product();
    expectOk(p.configureAcknowledgement({ enabled: true, template: 'Ticket {{ticket.number}}' }, ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureAcknowledgement({ enabled: true, template: 'Ticket {{ticket.number}}' }, ctx));
    expect(p.peekEvents()).toEqual([]);
  });

  it('survives a snapshot round trip, and a snapshot of before ADR-0050 reads as off', () => {
    const p = product();
    expectOk(p.configureAcknowledgement({ enabled: true, template: 'Ticket {{ticket.number}}' }, ctx));
    expect(Product.fromSnapshot(p.toSnapshot()).acknowledgement).toEqual({ enabled: true, template: 'Ticket {{ticket.number}}' });
    const old: Partial<ProductSnapshot> = p.toSnapshot();
    delete old.acknowledgement;
    expect(Product.fromSnapshot(old as ProductSnapshot).acknowledgement).toEqual({ enabled: false, template: null });
  });
});
