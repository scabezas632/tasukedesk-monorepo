import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product } from '../product.js';
import type { ProductSnapshot } from '../product.js';
import { InvalidEscalationNoticeSettingsError } from '../product.errors.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships: [], teamIds: [] },
});
const product = (): Product => {
  const created = expectOk(Product.create({ name: 'Acme', prefix: 'ACM', timeZone: 'America/Santiago' }, ctx));
  created.acknowledgeEvents(created.peekEvents());
  return created;
};

describe('the escalation notice of a product (ADR-0053 §1-2)', () => {
  it('is off by default, with no template', () => {
    expect(product().escalationNotice).toEqual({ enabled: false, template: null });
    expect(product().toSnapshot().escalationNotice).toBeNull();
  });

  it('keeps what a PRODUCT_ADMIN configures and records that it changed, never the text', () => {
    const p = product();
    expectOk(p.configureEscalationNotice({ enabled: true, template: '  Hola {{contact.firstName}}, {{ticket.number}}  ' }, ctx));

    expect(p.escalationNotice).toEqual({ enabled: true, template: 'Hola {{contact.firstName}}, {{ticket.number}}' });
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.escalation-notice-configured', { productId: p.id }]]);
  });

  it('cannot be turned on without a valid template saved', () => {
    const p = product();
    const refused = expectErr(p.configureEscalationNotice({ enabled: true, template: '   ' }, ctx), InvalidEscalationNoticeSettingsError);
    expect([refused.field, refused.reason]).toEqual(['template', 'REQUIRED']);
    expect(p.peekEvents()).toEqual([]);
  });

  it('may keep a template while it is off', () => {
    const p = product();
    expectOk(p.configureEscalationNotice({ enabled: false, template: 'Hola {{contact.firstName}}, {{ticket.number}}' }, ctx));
    expect(p.escalationNotice).toEqual({ enabled: false, template: 'Hola {{contact.firstName}}, {{ticket.number}}' });
  });

  it.each([
    ['a field outside the allowed ones', '{{ticket.subject}}', 'UNKNOWN_FIELD'],
    ['a malformed field', 'Hola {{ticket.number', 'MALFORMED'],
    ['a text over 2,000 characters', 'a'.repeat(2001), 'TOO_LONG'],
  ])('refuses %s, changing nothing', (_, template, reason) => {
    const p = product();
    const refused = expectErr(p.configureEscalationNotice({ enabled: false, template }, ctx), InvalidEscalationNoticeSettingsError);
    expect([refused.field, refused.reason]).toEqual(['template', reason]);
    expect(p.escalationNotice).toEqual({ enabled: false, template: null });
  });

  it('records nothing when the same configuration is saved again', () => {
    const p = product();
    expectOk(p.configureEscalationNotice({ enabled: true, template: 'Hola {{contact.firstName}}, {{ticket.number}}' }, ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureEscalationNotice({ enabled: true, template: 'Hola {{contact.firstName}}, {{ticket.number}}' }, ctx));
    expect(p.peekEvents()).toEqual([]);
  });

  it('survives a snapshot round trip, and a snapshot of before ADR-0053 reads as off', () => {
    const p = product();
    expectOk(p.configureEscalationNotice({ enabled: true, template: 'Hola {{contact.firstName}}, {{ticket.number}}' }, ctx));
    expect(Product.fromSnapshot(p.toSnapshot()).escalationNotice).toEqual({ enabled: true, template: 'Hola {{contact.firstName}}, {{ticket.number}}' });
    const old: Partial<ProductSnapshot> = p.toSnapshot();
    delete old.escalationNotice;
    expect(Product.fromSnapshot(old as ProductSnapshot).escalationNotice).toEqual({ enabled: false, template: null });
  });
});

describe('the escalation notice and the acknowledgement of a product', () => {
  it('are configured apart: one never changes the other', () => {
    const p = product();
    expectOk(p.configureEscalationNotice({ enabled: true, template: '{{ticket.number}}' }, ctx));
    expect(p.acknowledgement).toEqual({ enabled: false, template: null });
    expectOk(p.configureAcknowledgement({ enabled: true, template: 'Ticket {{ticket.number}}' }, ctx));
    expect(p.escalationNotice).toEqual({ enabled: true, template: '{{ticket.number}}' });
  });
});
