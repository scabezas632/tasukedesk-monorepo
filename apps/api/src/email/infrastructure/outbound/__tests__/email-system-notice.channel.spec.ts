import { beforeEach, describe, expect, it } from 'vitest';
import PostalMime from 'postal-mime';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemorySupportMailboxRepository } from '../../../../../test/in-memory/in-memory-support-mailbox.repository.js';
import { actors, PRODUCT, stubMailbox } from '../../../../../test/support/email-world.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Err, None, Ok, Some } from '../../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import type { OutboundSystemNotice } from '../../../../ticketing/application/ports/system-notice.channel.js';
import type { Mailbox, SentMail } from '../../../application/ports/mailbox.js';
import { SupportMailbox } from '../../../domain/support-mailbox.js';
import { InMemorySentReplyLedger } from '../email-reply.channel.js';
import { EmailSystemNoticeChannel } from '../email-system-notice.channel.js';

const NOTICE = '0199aaaa-0000-7000-8000-0000000000f1';
/** The origin the organization's panel is served from. */
const PANEL = 'https://desk.acme.example.com';

describe('EmailSystemNoticeChannel (ADR-0050 §5, ADR-0035 §4: an automatic notice leaves by the mailbox of the product)', () => {
  let clock: FakeClock;
  let mailboxes: InMemorySupportMailboxRepository;
  let ledger: InMemorySentReplyLedger;
  let sent: Array<{ raw: string; threadId: string | null }>;
  let sendAnswer: () => ReturnType<Mailbox['send']>;
  let foundSent: SentMail | undefined;
  let channel: EmailSystemNoticeChannel;
  let mailboxId: string;
  const contexts = (): DefaultDomainContextFactory => new DefaultDomainContextFactory(clock, new FakeIdGenerator());

  const register = async (plusAddressing: boolean): Promise<void> => {
    const mailbox = SupportMailbox.register({ address: 'soporte@acme.example.com', aliases: [], productId: PRODUCT, plusAddressing }, contexts().create({ actor: actors.tenantAdmin })).unwrap();
    mailbox.connect('sealed' as SealedSecret, contexts().create({ actor: actors.tenantAdmin }));
    expectOk(await mailboxes.save(mailbox));
    mailboxId = mailbox.id;
  };

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-10-12T12:00:00.000Z'));
    mailboxes = new InMemorySupportMailboxRepository();
    ledger = new InMemorySentReplyLedger();
    sent = [];
    foundSent = undefined;
    sendAnswer = () => Promise.resolve(Ok({ providerMessageId: 'snt1', threadId: 'thread-1', messageIdHeader: null }));
    await register(true);
    const transport = stubMailbox({
      send: (_, message) => {
        const { raw, threadId } = message as { raw: Uint8Array; threadId: string | null };
        sent.push({ raw: new TextDecoder().decode(raw), threadId });
        return sendAnswer();
      },
      findSent: () => Promise.resolve(Ok(foundSent === undefined ? None : Some(foundSent))),
    });
    channel = new EmailSystemNoticeChannel({ mailboxes, mailbox: transport, ledger, contexts: contexts(), clock, logger: new FakeAppLogger(), tenantId: () => TEST_TENANT_ID, panelOrigin: () => Promise.resolve(PANEL) });
  });

  const acknowledgement = (overrides: Partial<OutboundSystemNotice> = {}): OutboundSystemNotice => ({
    noticeId: NOTICE,
    kind: 'ACKNOWLEDGEMENT',
    ticketId: '00000000-0000-7000-8000-0000000000a1',
    productId: PRODUCT,
    ticketNumber: 'IBU-1042',
    subject: { kind: 'REPLY_TO', customerSubject: 'Mi pedido' },
    text: 'Recibimos tu mensaje: IBU-1042.',
    senderName: 'Soporte Acme',
    to: { displayName: 'Jane Doe', email: 'jane@example.org' },
    previousAttemptUncertain: false,
    thread: { threads: [{ mailboxId: 'another', threadId: 'thread-x' }], inReplyTo: 'first@example.org', references: ['first@example.org'] },
    ...overrides,
  });
  const headerOf = (parsed: Awaited<ReturnType<typeof PostalMime.parse>>, key: string): string | undefined => parsed.headers.find((header) => header.key === key)?.value;

  it('sends the acknowledgement in the thread of the e-mail, as an automatic reply that other responders leave alone', async () => {
    const outcome = await channel.deliver(acknowledgement({ thread: { threads: [{ mailboxId, threadId: 'thread-1' }], inReplyTo: 'first@example.org', references: ['first@example.org'] } }));
    expect(outcome).toEqual({ kind: 'SENT', emailMessageId: 'IBU-1042.0199aaaa0000700080000000000000f1@acme.example.com' });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.threadId).toBe('thread-1');
    const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
    expect(parsed).toMatchObject({
      from: { name: 'Soporte Acme', address: 'soporte@acme.example.com' },
      to: [{ address: 'jane@example.org' }],
      replyTo: [{ address: 'soporte+IBU-1042@acme.example.com' }],
      subject: 'Re: Mi pedido',
      messageId: '<IBU-1042.0199aaaa0000700080000000000000f1@acme.example.com>',
      inReplyTo: '<first@example.org>',
      references: '<first@example.org>',
      text: 'Recibimos tu mensaje: IBU-1042.',
    });
    expect(parsed.cc).toBeUndefined();
    expect(headerOf(parsed, 'auto-submitted')).toBe('auto-replied');
    expect(headerOf(parsed, 'x-auto-response-suppress')).toBe('All');
    expect((await ledger.find(NOTICE, 1)).unwrap()).toEqual({ providerMessageId: 'snt1', threadId: 'thread-1', messageIdHeader: null });
    expect(await ledger.sentFor([NOTICE])).toMatchObject([{ mailboxId }]); // ADR-0191 §7: where to look for it when the ticket is erased
  });

  it('answers to the mailbox\'s own address when the mailbox has its subaddress off (P12)', async () => {
    mailboxes = new InMemorySupportMailboxRepository();
    await register(false);
    channel = new EmailSystemNoticeChannel({ mailboxes, mailbox: stubMailbox({ send: (_, message) => { sent.push({ raw: new TextDecoder().decode((message as { raw: Uint8Array }).raw), threadId: null }); return sendAnswer(); } }), ledger, contexts: contexts(), clock, logger: new FakeAppLogger(), tenantId: () => TEST_TENANT_ID, panelOrigin: () => Promise.resolve(PANEL) });
    await channel.deliver(acknowledgement());
    expect((await PostalMime.parse(sent[0]?.raw ?? '')).replyTo).toEqual([expect.objectContaining({ address: 'soporte@acme.example.com' })]);
  });

  it('keeps a subject the sender wrote with line breaks on one line: it can never write another header', async () => {
    await channel.deliver(acknowledgement({ subject: { kind: 'REPLY_TO', customerSubject: 'Hola\r\nBcc: victim@example.org' } }));
    expect(sent[0]?.raw).not.toMatch(/^Bcc:/m);
    expect((await PostalMime.parse(sent[0]?.raw ?? '')).subject).toBe('Re: Hola Bcc: victim@example.org');
  });

  it('sends the NOT_SUPPORT notice with its fixed subject, and neither the number nor a subaddress anywhere', async () => {
    await channel.deliver(acknowledgement({ kind: 'NOT_SUPPORT', ticketNumber: null, subject: { kind: 'FIXED', text: 'Tu mensaje no llegó a soporte' }, text: 'Aviso fijo' }));
    const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
    expect(parsed).toMatchObject({ subject: 'Tu mensaje no llegó a soporte', replyTo: [{ address: 'soporte@acme.example.com' }], messageId: '<notice.0199aaaa0000700080000000000000f1@acme.example.com>' });
    expect(sent[0]?.raw).not.toContain('IBU-1042');
    expect(headerOf(parsed, 'auto-submitted')).toBe('auto-replied');
  });

  it('never sends twice: an attempt whose answer was lost is found in the Sent mail by its Message-ID', async () => {
    foundSent = { providerMessageId: 'snt0', threadId: 'thread-1', messageIdHeader: 'IBU-1042.0199aaaa0000700080000000000000f1@acme.example.com' };
    expect(await channel.deliver(acknowledgement({ previousAttemptUncertain: true }))).toEqual({ kind: 'SENT', emailMessageId: 'IBU-1042.0199aaaa0000700080000000000000f1@acme.example.com' });
    expect(sent).toEqual([]);
  });

  it('waits when the product has no connected mailbox, and says what the provider answered otherwise', async () => {
    mailboxes = new InMemorySupportMailboxRepository();
    channel = new EmailSystemNoticeChannel({ mailboxes, mailbox: stubMailbox({}), ledger, contexts: contexts(), clock, logger: new FakeAppLogger(), tenantId: () => TEST_TENANT_ID, panelOrigin: () => Promise.resolve(PANEL) });
    expect((await channel.deliver(acknowledgement())).kind).toBe('UNAVAILABLE');

    await register(true);
    const rejecting = (failure: Parameters<typeof Err>[0]) => new EmailSystemNoticeChannel({ mailboxes, mailbox: stubMailbox({ send: () => Promise.resolve(Err(failure) as never) }), ledger, contexts: contexts(), clock, logger: new FakeAppLogger(), tenantId: () => TEST_TENANT_ID, panelOrigin: () => Promise.resolve(PANEL) });
    expect(await rejecting({ kind: 'REJECTED', reason: 'RECIPIENT_REJECTED' }).deliver(acknowledgement())).toEqual({ kind: 'PERMANENT_FAILURE', reason: 'RECIPIENT_REJECTED' });
    expect(await rejecting({ kind: 'UNAVAILABLE' }).deliver(acknowledgement())).toEqual({ kind: 'TRANSIENT_FAILURE' });
  });

  // ADR-0108 §8: an administrator who pastes into a notice's template the address of a link copied from the panel brings its redirect page along.
  describe('an address of the panel\'s redirect page', () => {
    const TARGET = 'https://calendar.example.com/appointments/AcZ-1';
    const viaPanel = `${PANEL}/redirect?url=${encodeURIComponent(TARGET)}`;

    it('leads the customer to the address it leads to', async () => {
      await channel.deliver(acknowledgement({ text: `Agenda tu reunión: ${viaPanel}` }));
      const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
      expect(parsed.text).toBe(`Agenda tu reunión: ${TARGET}`);
    });

    it('leaves the notice as written when the organization has no known panel', async () => {
      channel = new EmailSystemNoticeChannel({ mailboxes, mailbox: stubMailbox({ send: (_, message) => { sent.push({ raw: new TextDecoder().decode((message as { raw: Uint8Array }).raw), threadId: null }); return sendAnswer(); } }), ledger, contexts: contexts(), clock, logger: new FakeAppLogger(), tenantId: () => TEST_TENANT_ID, panelOrigin: () => Promise.resolve(undefined) });
      await channel.deliver(acknowledgement({ text: `Agenda tu reunión: ${viaPanel}` }));
      const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
      expect(parsed.text).toBe(`Agenda tu reunión: ${viaPanel}`);
    });
  });
});
