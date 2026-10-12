import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { InvalidMailboxDataError } from '../email.errors.js';
import { MailboxMode, MailboxStatus, SupportMailbox } from '../support-mailbox.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const TOKEN = 'v1.sealed-refresh-token' as SealedSecret;

describe('SupportMailbox (ADR-0048 §2, §3)', () => {
  let clock: FakeClock;
  let ctx: () => DomainContext;
  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-12T10:00:00.000Z'));
    const factory = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    ctx = () => factory.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] } });
  });

  const registered = (overrides: Partial<Parameters<typeof SupportMailbox.register>[0]> = {}): SupportMailbox =>
    expectOk(SupportMailbox.register({ address: 'Soporte@Acme.example.com', aliases: [], productId: PRODUCT, ...overrides }, ctx()));

  it('is registered not connected yet, with its address normalized and the subaddressed Reply-To off by default (decision of 2026-10-12)', () => {
    const mailbox = registered({ aliases: ['Ayuda@acme.example.com'] });
    expect(mailbox.toSnapshot()).toMatchObject({
      address: 'soporte@acme.example.com',
      aliases: ['ayuda@acme.example.com'],
      productId: PRODUCT,
      plusAddressing: false,
      status: MailboxStatus.NOT_CONNECTED,
      refreshToken: null,
      connectedAt: null,
      createdAt: new Date('2026-10-12T10:00:00.000Z'),
    });
    expect(mailbox.addresses()).toEqual(['soporte@acme.example.com', 'ayuda@acme.example.com']);
    expect(mailbox.pullEvents().map((event) => [event.type, event.payload])).toEqual([['email.mailbox-registered', { mailboxId: mailbox.id, productId: PRODUCT }]]);
  });

  it('without a product is the default mailbox of the organization, whose mail goes to triage (P8)', () => {
    const mailbox = registered({ productId: null });
    expect(mailbox.productId).toBeNull();
    expect(mailbox.isDefault).toBe(true);
  });

  it.each<[string, Partial<Parameters<typeof SupportMailbox.register>[0]>, string]>([
    ['an address that is not one', { address: 'soporte' }, 'address'],
    ['a subaddressed address', { address: 'soporte+x@acme.example.com' }, 'address'],
    ['an alias that is not an address', { aliases: ['nope'] }, 'aliases'],
    ['an alias equal to the address', { aliases: ['SOPORTE@acme.example.com'] }, 'aliases'],
    ['the same alias twice', { aliases: ['a@acme.example.com', 'A@acme.example.com'] }, 'aliases'],
    ['more than ten aliases', { aliases: Array.from({ length: 11 }, (_, i) => `a${String(i)}@acme.example.com`) }, 'aliases'],
    ['a product that is not an id', { productId: 'acme' }, 'productId'],
  ])('refuses %s, naming the field only', (_, overrides, field) => {
    const error = expectErr(SupportMailbox.register({ address: 'soporte@acme.example.com', aliases: [], productId: PRODUCT, ...overrides }, ctx()), InvalidMailboxDataError);
    expect(error.field).toBe(field);
    expect(error.message).not.toContain('acme');
  });

  it('changes its aliases and its subaddress option, naming which fields changed', () => {
    const mailbox = registered();
    mailbox.pullEvents();
    expectOk(mailbox.update({ aliases: ['ayuda@acme.example.com'], plusAddressing: true }, ctx()));
    expect(mailbox.toSnapshot()).toMatchObject({ aliases: ['ayuda@acme.example.com'], plusAddressing: true });
    expect(mailbox.pullEvents().map((event) => [event.type, event.payload])).toEqual([['email.mailbox-updated', { mailboxId: mailbox.id, productId: PRODUCT, fields: ['aliases', 'plusAddressing'] }]]);
    expectOk(mailbox.update({ aliases: ['ayuda@acme.example.com'], plusAddressing: true }, ctx()));
    expect(mailbox.pullEvents()).toEqual([]); // nothing changed: nothing recorded
  });

  it('is ACTIVE by default, may be registered READ_ONLY, and switches its mode naming the field (decision of 2026-10-12)', () => {
    const active = registered();
    expect(active.mode).toBe(MailboxMode.ACTIVE);
    expect(active.isReadOnly).toBe(false);
    const shadow = registered({ mode: MailboxMode.READ_ONLY });
    expect(shadow.isReadOnly).toBe(true);
    active.pullEvents();
    expectOk(active.update({ mode: MailboxMode.READ_ONLY }, ctx()));
    expect(active.toSnapshot().mode).toBe(MailboxMode.READ_ONLY);
    expect(active.pullEvents().map((event) => event.payload)).toEqual([{ mailboxId: active.id, productId: PRODUCT, fields: ['mode'] }]);
    expectOk(active.update({ mode: MailboxMode.READ_ONLY }, ctx()));
    expect(active.pullEvents()).toEqual([]);
    expect(expectErr(active.update({ mode: 'SILENT' as never }, ctx()), InvalidMailboxDataError).field).toBe('mode');
    expect(expectErr(SupportMailbox.register({ address: 'x@acme.example.com', aliases: [], productId: PRODUCT, mode: 'SILENT' as never }, ctx()), InvalidMailboxDataError).field).toBe('mode');
  });

  it('is connected with a sealed refresh token, and disconnected when the token is revoked: the token is dropped and polling stops', () => {
    const mailbox = registered();
    mailbox.pullEvents();
    mailbox.connect(TOKEN, ctx());
    expect(mailbox.toSnapshot()).toMatchObject({ status: MailboxStatus.CONNECTED, refreshToken: TOKEN, connectedAt: clock.now(), disconnectedAt: null, disconnectReason: null });
    expect(mailbox.isConnected).toBe(true);
    clock.advance({ minutes: 5 });
    expect(mailbox.disconnect('REVOKED', ctx())).toBe(true);
    expect(mailbox.toSnapshot()).toMatchObject({ status: MailboxStatus.DISCONNECTED, refreshToken: null, disconnectedAt: clock.now(), disconnectReason: 'REVOKED' });
    expect(mailbox.disconnect('REVOKED', ctx())).toBe(false); // once
    expect(mailbox.pullEvents().map((event) => [event.type, event.payload])).toEqual([
      ['email.mailbox-connected', { mailboxId: mailbox.id, productId: PRODUCT }],
      ['email.mailbox-disconnected', { mailboxId: mailbox.id, productId: PRODUCT, reason: 'REVOKED' }],
    ]);
  });

  it('reconnects after a disconnection with a new token', () => {
    const mailbox = registered();
    mailbox.connect(TOKEN, ctx());
    mailbox.disconnect('BY_ADMIN', ctx());
    mailbox.connect('v1.another' as SealedSecret, ctx());
    expect(mailbox.toSnapshot()).toMatchObject({ status: MailboxStatus.CONNECTED, refreshToken: 'v1.another', disconnectReason: null });
  });

  it('never carries the address or the token in an event', () => {
    const mailbox = registered({ aliases: ['ayuda@acme.example.com'] });
    mailbox.connect(TOKEN, ctx());
    mailbox.update({ plusAddressing: true }, ctx());
    mailbox.disconnect('REVOKED', ctx());
    const text = JSON.stringify(mailbox.pullEvents().map((event) => event.payload));
    expect(text).not.toContain('acme');
    expect(text).not.toContain('sealed');
  });
});
