import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import PostalMime from 'postal-mime';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeReplySettingsDirectory } from '../../../../../test/fakes/fake-ticketing-ports.js';
import { InMemorySupportMailboxRepository } from '../../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { actors, PRODUCT, stubMailbox } from '../../../../../test/support/email-world.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Err, None, Ok, Some } from '../../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import type { OutboundReply } from '../../../../ticketing/application/ports/customer-reply.channel.js';
import type { Mailbox, MailboxFailure, SendRejection, SentMail } from '../../../application/ports/mailbox.js';
import { SupportMailbox } from '../../../domain/support-mailbox.js';
import { EmailReplyChannel, InMemorySentReplyLedger } from '../email-reply.channel.js';

const DELIVERY = '0199aaaa-0000-7000-8000-0000000000d1';

describe('EmailReplyChannel (ADR-0048 §8-9: a reply leaves by the mailbox of its product)', () => {
  let clock: FakeClock;
  let mailboxes: InMemorySupportMailboxRepository;
  let ledger: InMemorySentReplyLedger;
  let sent: Array<{ raw: string; threadId: string | null }>;
  let sendAnswer: () => ReturnType<Mailbox['send']>;
  let foundSent: SentMail | undefined;
  let channel: EmailReplyChannel;
  let mailboxId: string;
  let settings: FakeReplySettingsDirectory;
  let transport: Mailbox;
  const contexts = (): DefaultDomainContextFactory => new DefaultDomainContextFactory(clock, new FakeIdGenerator());

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-10-12T12:00:00.000Z'));
    mailboxes = new InMemorySupportMailboxRepository();
    ledger = new InMemorySentReplyLedger();
    sent = [];
    foundSent = undefined;
    sendAnswer = () => Promise.resolve(Ok({ providerMessageId: 'snt1', threadId: 'thread-1', messageIdHeader: `IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com` }));
    const mailbox = SupportMailbox.register({ address: 'soporte@acme.example.com', aliases: [], productId: PRODUCT, plusAddressing: true }, contexts().create({ actor: actors.tenantAdmin })).unwrap();
    mailbox.connect('sealed' as SealedSecret, contexts().create({ actor: actors.tenantAdmin }));
    expectOk(await mailboxes.save(mailbox));
    mailboxId = mailbox.id;
    transport = stubMailbox({
      send: (_, message) => {
        const { raw, threadId } = message as { raw: Uint8Array; threadId: string | null };
        sent.push({ raw: new TextDecoder().decode(raw), threadId });
        return sendAnswer();
      },
      findSent: () => Promise.resolve(Ok(foundSent === undefined ? None : Some(foundSent))),
    });
    settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Producto X', { quoteMode: 'LAST_CUSTOMER_MESSAGE' });
    channel = new EmailReplyChannel({ mailboxes, mailbox: transport, settings, ledger, contexts: contexts(), clock, logger: new FakeAppLogger(), tenantId: () => TEST_TENANT_ID });
  });

  const reply = (overrides: Partial<OutboundReply> = {}): OutboundReply => ({
    deliveryId: DELIVERY,
    ticketId: '00000000-0000-7000-8000-0000000000a1',
    ticketNumber: 'IBU-1042',
    productId: PRODUCT,
    source: 'EMAIL',
    customerSubject: 'Mi pedido',
    body: 'Ya salió.',
    signature: 'Ana · Producto X',
    senderName: 'Ana Pérez · Producto X',
    to: { displayName: 'Jane Doe', email: 'jane@example.org' },
    attachments: [],
    sendNumber: 1,
    previousAttemptUncertain: false,
    conversation: { cc: ['bo@example.org'], threads: [{ mailboxId: 'another', threadId: 'thread-x' }], inReplyTo: 'second@example.org', references: ['first@example.org', 'second@example.org'], quote: { body: 'Sigue sin llegar', at: new Date('2026-10-12T10:00:00.000Z') } },
    ...overrides,
  });

  it('sends one e-mail with the headers of the conversation, the subaddressed Reply-To, the sender name of the product and its files', async () => {
    const outcome = await channel.deliver(reply({ conversation: { ...reply().conversation!, threads: [{ mailboxId: 'm-other', threadId: 'x' }, { mailboxId, threadId: 'thread-1' }] }, attachments: [{ attachmentId: 'a1', filename: 'guía.pdf', contentType: 'application/pdf', size: 4, sha256: 'x', open: () => Promise.resolve(Readable.from([new TextEncoder().encode('%PDF')])) }] }));
    expect(outcome).toEqual({ kind: 'SENT', emailMessageId: 'IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com' });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.threadId).toBe('thread-1');
    const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
    expect(parsed).toMatchObject({
      from: { name: 'Ana Pérez · Producto X', address: 'soporte@acme.example.com' },
      to: [{ address: 'jane@example.org' }],
      cc: [{ address: 'bo@example.org' }],
      replyTo: [{ address: 'soporte+IBU-1042@acme.example.com' }],
      subject: 'Re: Mi pedido',
      messageId: '<IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com>',
      inReplyTo: '<second@example.org>',
    });
    expect(parsed.text).toContain('Ya salió.');
    expect(parsed.text).toContain('Ticket IBU-1042');
    expect(parsed.text).toContain('> Sigue sin llegar');
    expect(parsed.attachments.map((file) => file.filename)).toEqual(['guía.pdf']);
    expect((await ledger.find(DELIVERY, 1)).unwrap()).toEqual({ providerMessageId: 'snt1', threadId: 'thread-1', messageIdHeader: 'IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com' });
  });

  it.each<[string, (directory: FakeReplySettingsDirectory) => void]>([
    ['a product that quotes nothing (the default, ADR-0073 §3)', (directory) => directory.set(PRODUCT, 'Producto X', { quoteMode: 'NONE' })],
    ['a product whose settings cannot be read', () => undefined],
  ])('leaves the quote and its header out for %s, and keeps the body, the signature, the number and the threading', async (_, configure) => {
    settings = new FakeReplySettingsDirectory();
    configure(settings);
    channel = new EmailReplyChannel({ mailboxes, mailbox: transport, settings, ledger, contexts: contexts(), clock, logger: new FakeAppLogger(), tenantId: () => TEST_TENANT_ID });
    await channel.deliver(reply());
    const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
    expect(parsed.text).toContain('Ya salió.');
    expect(parsed.text).toContain('Ana · Producto X');
    expect(parsed.text).toContain('Ticket IBU-1042');
    expect(parsed.text).not.toContain('Sigue sin llegar');
    expect(parsed.text).not.toContain('Mensaje del');
    expect(parsed).toMatchObject({ inReplyTo: '<second@example.org>', references: '<first@example.org> <second@example.org>' });
  });

  it('starts a new thread when the ticket\'s mail came through another mailbox, and replies to the mailbox itself when the subaddress is off', async () => {
    const mailbox = (await mailboxes.findById(mailboxId)).unwrap();
    mailbox.update({ plusAddressing: false }, contexts().create({ actor: actors.tenantAdmin }));
    expectOk(await mailboxes.save(mailbox));
    await channel.deliver(reply());
    expect(sent[0]?.threadId).toBeNull();
    expect((await PostalMime.parse(sent[0]?.raw ?? '')).replyTo).toEqual([{ address: 'soporte@acme.example.com', name: '' }]);
  });

  it('never sends twice: a delivery recorded as sent, or found in the Sent mail by our Message-ID, is SENT', async () => {
    await ledger.record(DELIVERY, 1, { providerMessageId: 'snt0', threadId: 't', messageIdHeader: 'CA+rewritten@mail.gmail.com' });
    expect(await channel.deliver(reply({ previousAttemptUncertain: true }))).toEqual({ kind: 'SENT', emailMessageId: 'CA+rewritten@mail.gmail.com' });
    ledger = new InMemorySentReplyLedger();
    const fresh = new EmailReplyChannel({ ...(channel as unknown as { deps: ConstructorParameters<typeof EmailReplyChannel>[0] }).deps, ledger });
    foundSent = { providerMessageId: 'snt2', threadId: 't', messageIdHeader: 'IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com' };
    expect(await fresh.deliver(reply({ previousAttemptUncertain: true }))).toEqual({ kind: 'SENT', emailMessageId: 'IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com' });
    expect(sent).toEqual([]);
  });

  // ADR-0061 §3: every send of a reply has its own Message-ID and its own ledger row, so an uncertain retry of a resend never finds the earlier send.
  it('gives a resend its own Message-ID, and never takes the earlier send for it when its outcome is uncertain', async () => {
    const searched: string[] = [];
    const transport = stubMailbox({
      send: (_, message) => {
        sent.push({ raw: new TextDecoder().decode((message as { raw: Uint8Array }).raw), threadId: null });
        return Promise.resolve(Ok({ providerMessageId: 'snt2', threadId: 'thread-1', messageIdHeader: 'IBU-1042.0199aaaa0000700080000000000000d1-2@acme.example.com' }));
      },
      findSent: (_, messageId) => {
        searched.push(messageId);
        return Promise.resolve(Ok(None));
      },
    });
    const resending = new EmailReplyChannel({ ...(channel as unknown as { deps: ConstructorParameters<typeof EmailReplyChannel>[0] }).deps, mailbox: transport });
    await ledger.record(DELIVERY, 1, { providerMessageId: 'snt1', threadId: 'thread-1', messageIdHeader: 'IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com' });

    const outcome = await resending.deliver(reply({ sendNumber: 2, previousAttemptUncertain: true }));

    expect(searched).toEqual(['IBU-1042.0199aaaa0000700080000000000000d1-2@acme.example.com']);
    expect(sent).toHaveLength(1);
    expect((await PostalMime.parse(sent[0]?.raw ?? '')).messageId).toBe('<IBU-1042.0199aaaa0000700080000000000000d1-2@acme.example.com>');
    expect(outcome).toEqual({ kind: 'SENT', emailMessageId: 'IBU-1042.0199aaaa0000700080000000000000d1-2@acme.example.com' });
    expect((await ledger.find(DELIVERY, 1)).unwrap().providerMessageId).toBe('snt1');
    expect((await ledger.find(DELIVERY, 2)).unwrap().providerMessageId).toBe('snt2');
  });

  it.each(['WEB', 'API'] as const)('never sends an e-mail for a reply of a %s ticket: that one has its own delivery (DeliverReply never hands it over)', async (source) => {
    expect(await channel.deliver(reply({ source }))).toEqual({ kind: 'PERMANENT_FAILURE', reason: 'MESSAGE_REJECTED' });
    expect(sent).toEqual([]);
  });

  it('waits without spending attempts while the product has no connected mailbox (ADR-0048 review warning 2)', async () => {
    expect(await channel.deliver(reply({ productId: '00000000-0000-7000-8000-0000000000ff' }))).toEqual({ kind: 'UNAVAILABLE', until: new Date(clock.now().getTime() + 60_000) });
    const mailbox = (await mailboxes.findById(mailboxId)).unwrap();
    mailbox.disconnect('REVOKED', contexts().create({ actor: actors.tenantAdmin }));
    expectOk(await mailboxes.save(mailbox));
    expect((await channel.deliver(reply())).kind).toBe('UNAVAILABLE');
    expect(sent).toEqual([]);
  });

  it.each<[string, MailboxFailure | SendRejection, unknown]>([
    ['an invalid recipient', { kind: 'REJECTED', reason: 'RECIPIENT_REJECTED' }, { kind: 'PERMANENT_FAILURE', reason: 'RECIPIENT_REJECTED' }],
    ['a refused message', { kind: 'REJECTED', reason: 'MESSAGE_REJECTED' }, { kind: 'PERMANENT_FAILURE', reason: 'MESSAGE_REJECTED' }],
    ['a quota or a server error', { kind: 'UNAVAILABLE', retryAt: new Date('2026-10-12T12:05:00.000Z') }, { kind: 'TRANSIENT_FAILURE', retryAt: new Date('2026-10-12T12:05:00.000Z') }],
  ])('maps %s', async (_, failure, expected) => {
    sendAnswer = () => Promise.resolve(Err(failure));
    expect(await channel.deliver(reply())).toEqual(expected);
  });

  it('disconnects the mailbox when Google revoked the grant, and waits', async () => {
    sendAnswer = () => Promise.resolve(Err({ kind: 'REVOKED' }));
    expect((await channel.deliver(reply())).kind).toBe('UNAVAILABLE');
    expect((await mailboxes.findById(mailboxId)).unwrap().toSnapshot()).toMatchObject({ status: 'DISCONNECTED', disconnectReason: 'REVOKED' });
  });
});
