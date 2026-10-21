import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_REPLY_SETTINGS } from '../../../shared/kernel/reply-settings.js';
import type { ReplySettings } from '../../../shared/kernel/reply-settings.js';
import { Product } from '../product.js';
import { InvalidReplySettingsError } from '../product.errors.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships: [], teamIds: [] },
});
const product = (): Product => {
  const created = expectOk(Product.create({ name: 'Acme', prefix: 'ACM', timeZone: 'America/Santiago' }, ctx));
  created.acknowledgeEvents(created.peekEvents());
  return created;
};
const settings = (overrides: Partial<ReplySettings> = {}): ReplySettings => ({ undoWindowSeconds: 30, senderName: 'PRODUCT_ONLY', signature: '{{agent.displayName}} · {{product.name}}', customerLanguage: 'en', quoteMode: 'LAST_CUSTOMER_MESSAGE', ...overrides });

describe('the reply settings of a product (ADR-0008, ADR-0048 §8, decisions P4 and P6)', () => {
  it('starts with the defaults: a 10 s window, agent and product as sender, no signature, Spanish, no quote', () => {
    expect(product().replySettings).toEqual(DEFAULT_REPLY_SETTINGS);
    expect(product().replySettings.quoteMode).toBe('NONE');
    expect(product().toSnapshot().replySettings).toBeNull();
  });

  it('keeps what a PRODUCT_ADMIN configures and records that it changed, never what it is', () => {
    const p = product();
    expectOk(p.configureReplySettings(settings(), ctx));

    expect(p.replySettings).toEqual(settings());
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.reply-settings-configured', { productId: p.id }]]);
  });

  it('normalizes the signature (trimmed, NFC) and keeps an empty one as no signature', () => {
    const p = product();
    expectOk(p.configureReplySettings(settings({ signature: '  Café {{ team.name }}  ' }), ctx));
    expect(p.replySettings.signature).toBe('Café {{ team.name }}');
    expectOk(p.configureReplySettings(settings({ signature: '   ' }), ctx));
    expect(p.replySettings.signature).toBeNull();
  });

  it('changes nothing and records nothing when the settings are the same', () => {
    const p = product();
    expectOk(p.configureReplySettings(settings(), ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureReplySettings(settings(), ctx));
    expect(p.peekEvents()).toEqual([]);
  });

  it.each<[string, Partial<ReplySettings>, string, string | undefined]>([
    ['a negative window', { undoWindowSeconds: -1 }, 'undoWindowSeconds', undefined],
    ['a window over a minute', { undoWindowSeconds: 61 }, 'undoWindowSeconds', undefined],
    ['a window that is not whole seconds', { undoWindowSeconds: 1.5 }, 'undoWindowSeconds', undefined],
    ['an unknown sender name option', { senderName: 'AGENT_ONLY' as never }, 'senderName', undefined],
    ['an unknown language', { customerLanguage: 'pt' as never }, 'customerLanguage', undefined],
    ['an unknown quote mode', { quoteMode: 'ALL_MESSAGES' as never }, 'quoteMode', undefined],
    ['the agent e-mail in the signature', { signature: 'Write to {{agent.email}}' }, 'signature', 'UNKNOWN_FIELD'],
    ['an unclosed smart field', { signature: '{{agent.displayName' }, 'signature', 'MALFORMED'],
    ['a signature that is too long', { signature: 'x'.repeat(1001) }, 'signature', 'TOO_LONG'],
  ])('refuses %s, naming the field and never the value', (_, overrides, field, reason) => {
    const p = product();
    const refused = expectErr(p.configureReplySettings(settings(overrides), ctx), InvalidReplySettingsError);
    expect([refused.field, refused.reason]).toEqual([field, reason]);
    expect(refused.message).not.toContain('agent.email');
    expect(p.replySettings).toEqual(DEFAULT_REPLY_SETTINGS);
    expect(p.peekEvents()).toEqual([]);
  });

  it('records a change of the quote mode alone (ADR-0073 §3)', () => {
    const p = product();
    expectOk(p.configureReplySettings(settings({ quoteMode: 'NONE' }), ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureReplySettings(settings(), ctx));
    expect(p.replySettings.quoteMode).toBe('LAST_CUSTOMER_MESSAGE');
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.reply-settings-configured', { productId: p.id }]]);
  });

  it('survives a round trip through its snapshot', () => {
    const p = product();
    expectOk(p.configureReplySettings(settings(), ctx));
    expect(Product.fromSnapshot(p.toSnapshot()).replySettings).toEqual(settings());
  });
});
