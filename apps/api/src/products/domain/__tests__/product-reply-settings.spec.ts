import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_REPLY_SETTINGS } from '../../../shared/kernel/reply-settings.js';
import type { ReplySettings } from '../../../shared/kernel/reply-settings.js';
import { Product } from '../product.js';
import { AttachmentNotFoundError, AttachmentTooLargeError, TooManyAttachmentsError } from '../../../shared/kernel/attachment-file.js';
import { InvalidReplySettingsError } from '../product.errors.js';
import { MAX_SIGNATURE_FILE_BYTES, MAX_SIGNATURE_FILES } from '../signature-files.js';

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
    ['a signature that is too long', { signature: 'x'.repeat(2001) }, 'signature', 'TOO_LONG'],
    ['HTML in the signature (ADR-0087 §2)', { signature: '<b>{{agent.displayName}}</b>' }, 'signature', 'HTML_NOT_ALLOWED'],
    ['an image that is not a signature file', { signature: '![logo](attachment:01900000-0000-7000-8000-00000000f0ff)' }, 'signature', 'ATTACHMENT_NOT_LISTED'],
    ['a smart field in a code span', { signature: '`{{ticket.number}}`' }, 'signature', 'FIELD_OUTSIDE_TEXT'],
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

  it('keeps a signature of the subset as markdown, as the admin wrote it (ADR-0087 §5)', () => {
    const p = product();
    const signature = '**{{agent.displayName}}**\n*{{team.name}}* · [Acme](https://acme.example)';
    expectOk(p.configureReplySettings(settings({ signature }), ctx));
    expect(p.replySettings.signature).toBe(signature);
  });
});

/** ADR-0087 §5 and assumption A6: the signature's own files, images a browser draws, at most 3 of at most 1 MiB each, in the attachment store. */
describe('the files of a product signature (ADR-0087 §5)', () => {
  const LOGO = '01900000-0000-7000-8000-00000000f001';
  const file = (n: number, size = 1000) => ({ id: `01900000-0000-7000-8000-00000000f00${n}`, size });

  it('takes at most three files of at most 1 MiB each, and records that the settings changed, never what they are', () => {
    expect([MAX_SIGNATURE_FILES, MAX_SIGNATURE_FILE_BYTES]).toEqual([3, 1024 * 1024]);
    const p = product();
    expectOk(p.attachSignatureFile(file(1, MAX_SIGNATURE_FILE_BYTES), ctx));
    expectOk(p.attachSignatureFile(file(2), ctx));
    expectOk(p.attachSignatureFile(file(3), ctx));
    expect(p.signatureFiles.map((f) => f.id)).toEqual([file(1).id, file(2).id, file(3).id]);
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual(Array.from({ length: 3 }, () => ['products.reply-settings-configured', { productId: p.id }]));
    p.acknowledgeEvents(p.peekEvents());

    expectErr(p.attachSignatureFile(file(4), ctx), TooManyAttachmentsError);
    expect(p.signatureFiles).toHaveLength(3);
    expect(p.peekEvents()).toEqual([]);
  });

  it('refuses a file over 1 MiB, before and whatever the others weigh', () => {
    const p = product();
    expect(expectErr(p.attachSignatureFile(file(1, MAX_SIGNATURE_FILE_BYTES + 1), ctx), AttachmentTooLargeError).scope).toBe('FILE');
    expect(p.signatureFiles).toEqual([]);
    expect(p.peekEvents()).toEqual([]);
  });

  it('lets the signature show its own images, and only those', () => {
    const p = product();
    const template = `![Acme](attachment:${LOGO})\n{{agent.displayName}}`;
    expect(expectErr(p.configureReplySettings(settings({ signature: template }), ctx), InvalidReplySettingsError).reason).toBe('ATTACHMENT_NOT_LISTED');
    expectOk(p.attachSignatureFile({ id: LOGO, size: 2048 }, ctx));
    expectOk(p.configureReplySettings(settings({ signature: template }), ctx));
    expect(p.replySettings.signature).toBe(template);
  });

  it('detaches a file the signature does not show, by its id in any letter case; one it shows stays until the signature stops showing it', () => {
    const p = product();
    expectOk(p.attachSignatureFile({ id: LOGO, size: 2048 }, ctx));
    expectOk(p.attachSignatureFile(file(2), ctx));
    expectOk(p.configureReplySettings(settings({ signature: `![Acme](attachment:${LOGO})` }), ctx));
    p.acknowledgeEvents(p.peekEvents());

    expect(expectErr(p.detachSignatureFile(LOGO, ctx), InvalidReplySettingsError).reason).toBe('ATTACHMENT_IN_USE');
    expectErr(p.detachSignatureFile('01900000-0000-7000-8000-00000000f0ff', ctx), AttachmentNotFoundError);
    expectErr(p.detachSignatureFile('not-an-id', ctx), AttachmentNotFoundError);
    expect(p.peekEvents()).toEqual([]);

    expectOk(p.detachSignatureFile(file(2).id.toUpperCase(), ctx));
    expect(p.signatureFiles.map((f) => f.id)).toEqual([LOGO]);
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([['products.reply-settings-configured', { productId: p.id }]]);

    expectOk(p.configureReplySettings(settings({ signature: '{{agent.displayName}}' }), ctx));
    expectOk(p.detachSignatureFile(LOGO, ctx));
    expect(p.signatureFiles).toEqual([]);
  });

  it('survives a round trip through its snapshot, and reads none from a snapshot of before', () => {
    const p = product();
    expectOk(p.attachSignatureFile({ id: LOGO, size: 2048 }, ctx));
    expect(Product.fromSnapshot(p.toSnapshot()).signatureFiles).toEqual([{ id: LOGO, size: 2048 }]);
    const before: Parameters<typeof Product.fromSnapshot>[0] = p.toSnapshot();
    delete (before as { signatureFiles?: unknown }).signatureFiles; // a product stored before ADR-0087
    expect(Product.fromSnapshot(before).signatureFiles).toEqual([]);
  });
});
