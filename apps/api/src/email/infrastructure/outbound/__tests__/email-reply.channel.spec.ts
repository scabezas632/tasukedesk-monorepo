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
/** The origin the organization's panel is served from. */
const PANEL = 'https://desk.acme.example.com';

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
    channel = new EmailReplyChannel({ mailboxes, mailbox: transport, settings, ledger, contexts: contexts(), clock, logger: new FakeAppLogger(), tenantId: () => TEST_TENANT_ID, panelOrigin: () => Promise.resolve(PANEL) });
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
    bodyFormat: 'PLAIN',
    signatureImages: [],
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
    channel = new EmailReplyChannel({ mailboxes, mailbox: transport, settings, ledger, contexts: contexts(), clock, logger: new FakeAppLogger(), tenantId: () => TEST_TENANT_ID, panelOrigin: () => Promise.resolve(PANEL) });
    await channel.deliver(reply());
    const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
    expect(parsed.text).toContain('Ya salió.');
    expect(parsed.text).toContain('Ana · Producto X');
    expect(parsed.text).toContain('Ticket IBU-1042');
    expect(parsed.text).not.toContain('Sigue sin llegar');
    expect(parsed.text).not.toContain('Mensaje del');
    expect(parsed).toMatchObject({ inReplyTo: '<second@example.org>', references: '<first@example.org> <second@example.org>' });
  });

  // ADR-0141 §5: the history the agent asked to include goes under the reply, in the text and the HTML, in place of the quote.
  describe('with the conversation included (ADR-0141 §5)', () => {
    const history = [
      { author: 'Ana Pérez · Producto X', at: new Date('2026-10-12T11:00:00.000Z'), body: 'Ya salió, **gracias**.', bodyFormat: 'MARKDOWN' as const, attachmentNames: ['guía.pdf'] },
      { author: '', at: new Date('2026-10-12T10:00:00.000Z'), body: 'Sigue <sin> llegar', bodyFormat: 'PLAIN' as const, attachmentNames: [] },
    ];
    const withHistory = (overrides: Partial<OutboundReply> = {}) => reply({ bodyFormat: 'MARKDOWN', conversation: { ...reply().conversation!, quote: null, history }, ...overrides });

    it('writes the messages under the reply in the text and the HTML, with the names of their files and nothing attached', async () => {
      await channel.deliver(withHistory());
      const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
      expect(parsed.text).toContain('Conversación anterior');
      expect(parsed.text).toContain('Ana Pérez · Producto X · 12 oct 2026, 11:00 UTC');
      expect(parsed.text).toContain('Ya salió, gracias.');
      expect(parsed.text).toContain('Archivos: guía.pdf');
      expect(parsed.text).toContain('Cliente · 12 oct 2026, 10:00 UTC');
      expect(parsed.html).toContain('Conversación anterior');
      expect(parsed.html).toContain('<strong>gracias</strong>');
      expect(parsed.attachments).toEqual([]);
    });

    it('escapes the text of a plain message in the HTML', async () => {
      await channel.deliver(withHistory());
      const html = (await PostalMime.parse(sent[0]?.raw ?? '')).html ?? '';
      expect(html).toContain('Sigue &lt;sin&gt; llegar');
      expect(html).not.toContain('<sin>');
    });

    it('writes it in the language of the product', async () => {
      settings.set(PRODUCT, 'Producto X', { customerLanguage: 'en' });
      await channel.deliver(withHistory());
      const text = (await PostalMime.parse(sent[0]?.raw ?? '')).text ?? '';
      expect(text).toContain('Previous conversation');
      expect(text).toContain('Files: guía.pdf');
    });

    it('writes no history for a reply that does not carry one: the quote stays as it was', async () => {
      await channel.deliver(reply());
      const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
      expect(parsed.text).toContain('> Sigue sin llegar');
      expect(parsed.text).not.toContain('Conversación anterior');
    });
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
    await ledger.record(DELIVERY, 1, { providerMessageId: 'snt0', threadId: 't', messageIdHeader: 'CA+rewritten@mail.gmail.com' }, null);
    expect(await channel.deliver(reply({ previousAttemptUncertain: true }))).toEqual({ kind: 'SENT', emailMessageId: 'CA+rewritten@mail.gmail.com' });
    ledger = new InMemorySentReplyLedger();
    const fresh = new EmailReplyChannel({ ...(channel as unknown as { deps: ConstructorParameters<typeof EmailReplyChannel>[0] }).deps, ledger });
    foundSent = { providerMessageId: 'snt2', threadId: 't', messageIdHeader: 'IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com' };
    expect(await fresh.deliver(reply({ previousAttemptUncertain: true }))).toEqual({ kind: 'SENT', emailMessageId: 'IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com' });
    expect(sent).toEqual([]);
  });

  // ADR-0145 §8: the link is the channel's to write: the text the agent wrote never has it.
  it.each(['PLAIN', 'MARKDOWN'] as const)('writes the link to complete the missing fields under a %s reply, and nothing of it in one without', async (bodyFormat) => {
    const fieldsLink = 'https://api.acme.example.com/v1/public/field-requests/a.b.c';
    await channel.deliver(reply({ bodyFormat, fieldsLink }));
    const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
    expect(parsed.text).toContain(`Ya salió.\n\nCompleta aquí los datos que faltan:\n${fieldsLink}\n\n-- \nAna`);
    if (bodyFormat === 'MARKDOWN') expect(parsed.html).toContain(`href="${fieldsLink}"`);
    await channel.deliver(reply({ bodyFormat }));
    const plain = await PostalMime.parse(sent[1]?.raw ?? '');
    expect(`${plain.text ?? ''}${plain.html ?? ''}`).not.toMatch(/datos que faltan|field-requests/);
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
    await ledger.record(DELIVERY, 1, { providerMessageId: 'snt1', threadId: 'thread-1', messageIdHeader: 'IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com' }, null);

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

  // ADR-0087 §7: a PLAIN reply (stored before the change, or written in Slack) leaves exactly as before, text/plain only: these are its bytes.
  it('sends a PLAIN reply byte for byte as before, with and without files', async () => {
    const pdf = { attachmentId: 'a1', filename: 'guía.pdf', contentType: 'application/pdf', size: 4, sha256: 'x', open: () => Promise.resolve(Readable.from([new TextEncoder().encode('%PDF')])) };
    await channel.deliver(reply());
    await channel.deliver(reply({ attachments: [pdf] }));
    for (const each of sent) expect(each.raw.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/); // every line ends in CRLF (a snapshot reads both as one)
    const [plain, withFile] = sent.map((each) => each.raw.replace(/tasuke-[0-9a-f]{24}/g, 'tasuke-BOUNDARY'));
    expect(plain).toMatchInlineSnapshot(`
      "From: =?UTF-8?B?QW5hIFDDqXJleiDCtyBQcm9kdWN0byBY?= <soporte@acme.example.com>
      To: "Jane Doe" <jane@example.org>
      Cc: <bo@example.org>
      Reply-To: <soporte+IBU-1042@acme.example.com>
      Subject: Re: Mi pedido
      Date: Mon, 12 Oct 2026 12:00:00 +0000
      Message-ID: <IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com>
      In-Reply-To: <second@example.org>
      References: <first@example.org>
       <second@example.org>
      MIME-Version: 1.0
      Content-Type: text/plain; charset=UTF-8
      Content-Transfer-Encoding: base64

      WWEgc2FsacOzLgoKLS0gCkFuYSDCtyBQcm9kdWN0byBYCgpUaWNrZXQgSUJVLTEwNDIgwrcgUGFy
      YSBzZWd1aXIgbGEgY29udmVyc2FjacOzbiwgcmVzcG9uZGUgYSBlc3RlIGNvcnJlby4KCk1lbnNh
      amUgZGVsIDEyIG9jdCAyMDI2LCAxMDowMCBVVEM6Cj4gU2lndWUgc2luIGxsZWdhcg==
      "
    `);
    expect(withFile).toMatchInlineSnapshot(`
      "From: =?UTF-8?B?QW5hIFDDqXJleiDCtyBQcm9kdWN0byBY?= <soporte@acme.example.com>
      To: "Jane Doe" <jane@example.org>
      Cc: <bo@example.org>
      Reply-To: <soporte+IBU-1042@acme.example.com>
      Subject: Re: Mi pedido
      Date: Mon, 12 Oct 2026 12:00:00 +0000
      Message-ID: <IBU-1042.0199aaaa0000700080000000000000d1@acme.example.com>
      In-Reply-To: <second@example.org>
      References: <first@example.org>
       <second@example.org>
      MIME-Version: 1.0
      Content-Type: multipart/mixed; boundary="tasuke-BOUNDARY"

      --tasuke-BOUNDARY
      Content-Type: text/plain; charset=UTF-8
      Content-Transfer-Encoding: base64

      WWEgc2FsacOzLgoKLS0gCkFuYSDCtyBQcm9kdWN0byBYCgpUaWNrZXQgSUJVLTEwNDIgwrcgUGFy
      YSBzZWd1aXIgbGEgY29udmVyc2FjacOzbiwgcmVzcG9uZGUgYSBlc3RlIGNvcnJlby4KCk1lbnNh
      amUgZGVsIDEyIG9jdCAyMDI2LCAxMDowMCBVVEM6Cj4gU2lndWUgc2luIGxsZWdhcg==
      --tasuke-BOUNDARY
      Content-Type: application/pdf; name="=?UTF-8?B?Z3XDrWEucGRm?="
      Content-Disposition: attachment; filename*=UTF-8''gu%C3%ADa.pdf
      Content-Transfer-Encoding: base64

      JVBERg==
      --tasuke-BOUNDARY--
      "
    `);
  });

  describe('a MARKDOWN reply (ADR-0087 §7)', () => {
    const IMAGE = '0199aaaa-0000-7000-8000-00000000f001';
    const NAMED = '0199aaaa-0000-7000-8000-00000000f002';
    const LOOSE = '0199aaaa-0000-7000-8000-00000000f003';
    const LOGO = '0199aaaa-0000-7000-8000-00000000f101';
    const SEAL = '0199aaaa-0000-7000-8000-00000000f102';
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    const LOGO_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 2]);
    const file = (attachmentId: string, filename: string, contentType: string, content: Uint8Array) => ({ attachmentId, filename, contentType, size: content.length, sha256: 'x', open: () => Promise.resolve(Readable.from([content])) });
    const markdown = (overrides: Partial<OutboundReply> = {}): OutboundReply =>
      reply({
        bodyFormat: 'MARKDOWN',
        body: `## Tu pedido\n\nYa **salió**: [seguimiento](https://track.example.com/1)\n\n![captura](attachment:${IMAGE}) y [factura.pdf](attachment:${NAMED})`,
        signature: `**Ana** · Producto X\n\n![logo](attachment:${LOGO}) ![sello](attachment:${SEAL})`,
        signatureImages: [{ attachmentId: LOGO, filename: 'logo.png', contentType: 'image/png', content: LOGO_PNG }], // the seal could not be read
        attachments: [file(IMAGE, 'captura.png', 'image/png', PNG), file(NAMED, 'factura.pdf', 'application/pdf', new TextEncoder().encode('%PDF')), file(LOOSE, 'notas.txt', 'text/plain', new TextEncoder().encode('notas'))],
        conversation: { ...reply().conversation!, quote: { body: 'Sigue sin <b>llegar</b>', at: new Date('2026-10-12T10:00:00.000Z') } },
        ...overrides,
      });
    const tree = (raw: string): string[] => [...raw.matchAll(/^Content-Type: ([^;\r\n]+)/gm)].map((match) => match[1] ?? '');

    it('leaves as multipart/alternative: the derived text and the HTML of the same markdown, the inline images as cid: parts, the other files attached', async () => {
      expect((await channel.deliver(markdown())).kind).toBe('SENT');
      const raw = sent[0]?.raw ?? '';
      expect(tree(raw)).toEqual(['multipart/mixed', 'multipart/alternative', 'text/plain', 'multipart/related', 'text/html', 'image/png', 'image/png', 'application/pdf', 'text/plain']);
      expect([...new TextEncoder().encode(raw)].every((byte) => byte < 128)).toBe(true);
      const parsed = await PostalMime.parse(raw);
      expect(parsed.text?.trim()).toBe(
        [
          'Tu pedido',
          '',
          'Ya salió: seguimiento <https://track.example.com/1>',
          '',
          '[imagen: captura] y factura.pdf',
          '',
          '-- ',
          'Ana · Producto X',
          '',
          '[imagen: logo] [imagen: sello]',
          '',
          'Ticket IBU-1042 · Para seguir la conversación, responde a este correo.',
          '',
          'Mensaje del 12 oct 2026, 10:00 UTC:',
          '> Sigue sin <b>llegar</b>',
        ].join('\n'),
      );
      const html = parsed.html ?? '';
      expect(html).toMatch(/<h3[^>]*>Tu pedido<\/h3>/);
      expect(html).toContain('Ya <strong>salió</strong>: <a href="https://track.example.com/1">seguimiento</a>');
      expect(html).toContain('y factura.pdf');
      expect(html).toContain('<strong>Ana</strong> · Producto X');
      expect(html).toContain('[imagen: sello]'); // a signature image that could not be read: its label, the reply still leaves
      expect(html).toContain('Sigue sin &lt;b&gt;llegar&lt;/b&gt;');
      expect(html.indexOf('--&nbsp;')).toBeGreaterThan(html.indexOf('factura.pdf'));
      expect(html.indexOf('--&nbsp;')).toBeLessThan(html.indexOf('<strong>Ana</strong>'));
      expect(html).toContain('Ticket IBU-1042 · Para seguir la conversación, responde a este correo.');
      expect(html).not.toMatch(/src="(?!cid:)/);
      const inline = parsed.attachments.filter((each) => each.related === true);
      expect(inline.map((each) => [each.filename, each.disposition, new Uint8Array(each.content as ArrayBuffer)])).toEqual([
        ['captura.png', 'inline', PNG],
        ['logo.png', 'inline', LOGO_PNG],
      ]);
      for (const each of inline) expect(html).toContain(`src="cid:${(each.contentId ?? '').replace(/^<|>$/g, '')}"`);
      expect(html.match(/<img /g)).toHaveLength(2);
      expect(parsed.attachments.filter((each) => each.related !== true).map((each) => [each.filename, each.disposition])).toEqual([
        ['factura.pdf', 'attachment'],
        ['notas.txt', 'attachment'],
      ]);
    });

    it('labels the images in English for a product whose customers read English', async () => {
      settings.set(PRODUCT, 'Producto X', { customerLanguage: 'en' });
      await channel.deliver(markdown());
      const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
      expect(parsed.text).toContain('[image: captura] y factura.pdf');
      expect(parsed.text).toContain('[image: logo] [image: sello]');
      expect(parsed.html).toContain('[image: sello]');
      expect(parsed.html).toContain('To continue the conversation');
    });

    it('needs no multipart/related nor multipart/mixed when nothing is shown inline nor attached, and has no signature block without a signature', async () => {
      await channel.deliver(markdown({ body: 'Ya *salió*.', signature: null, signatureImages: [], attachments: [] }));
      const raw = sent[0]?.raw ?? '';
      expect(tree(raw)).toEqual(['multipart/alternative', 'text/plain', 'text/html']);
      const parsed = await PostalMime.parse(raw);
      expect(parsed.text?.startsWith('Ya salió.\n\nTicket IBU-1042')).toBe(true);
      expect(parsed.html).toContain('<em>salió</em>');
      expect(parsed.html).not.toContain('--&nbsp;');
    });

    it('sends a file both shown and named only once, inline', async () => {
      await channel.deliver(markdown({ body: `![captura](attachment:${IMAGE}) [captura.png](attachment:${IMAGE})`, attachments: [file(IMAGE, 'captura.png', 'image/png', PNG)], signature: null, signatureImages: [] }));
      const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
      expect(parsed.attachments.map((each) => [each.filename, each.disposition])).toEqual([['captura.png', 'inline']]);
    });
  });

  it('disconnects the mailbox when Google revoked the grant, and waits', async () => {
    sendAnswer = () => Promise.resolve(Err({ kind: 'REVOKED' }));
    expect((await channel.deliver(reply())).kind).toBe('UNAVAILABLE');
    expect((await mailboxes.findById(mailboxId)).unwrap().toSnapshot()).toMatchObject({ status: 'DISCONNECTED', disconnectReason: 'REVOKED' });
  });

  // ADR-0108 §8: an agent who copies a message shown in the panel brings its redirect page along, which only an agent's session opens.
  describe('a link of the panel\'s redirect page', () => {
    const TARGET = 'https://calendar.example.com/appointments/AcZ-1';
    const viaPanel = `${PANEL}/redirect?url=${encodeURIComponent(TARGET)}`;

    it('leads the customer to the address it leads to, in the HTML and the text of a markdown reply and of its signature', async () => {
      await channel.deliver(reply({ bodyFormat: 'MARKDOWN', body: `Agenda [Eduardo](${viaPanel}) o ${viaPanel}`, signature: `[Calendario](${viaPanel})` }));
      const raw = sent[0]?.raw ?? '';
      const parsed = await PostalMime.parse(raw);
      expect(parsed.html).toContain(`<a href="${TARGET}">Eduardo</a> o ${TARGET}`);
      expect(parsed.html).toContain(`<a href="${TARGET}">Calendario</a>`);
      expect(parsed.text).toContain(`Agenda Eduardo <${TARGET}> o ${TARGET}`);
      expect(parsed.text).toContain(`Calendario <${TARGET}>`);
      expect(`${parsed.html ?? ''}${parsed.text ?? ''}`).not.toContain('/redirect');
    });

    it('leads the customer to the address it leads to in a plain reply and in the conversation under a reply', async () => {
      const history = [{ author: 'Ana', at: new Date('2026-10-12T11:00:00.000Z'), body: `[Agenda](${viaPanel})`, bodyFormat: 'MARKDOWN' as const, attachmentNames: [] }, { author: 'Ana', at: new Date('2026-10-12T10:00:00.000Z'), body: `Agenda: ${viaPanel}`, bodyFormat: 'PLAIN' as const, attachmentNames: [] }];
      await channel.deliver(reply({ body: `Agenda: ${viaPanel}`, signature: `Calendario: ${viaPanel}`, conversation: { ...reply().conversation!, quote: null, history } }));
      const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
      expect(parsed.text).toContain(`Agenda: ${TARGET}`);
      expect(parsed.text).toContain(`Calendario: ${TARGET}`);
      expect(parsed.text).toContain(`Agenda <${TARGET}>`);
      expect(parsed.text).not.toContain('/redirect');
    });

    it('leaves a redirect page of another site as the agent wrote it', async () => {
      const other = `https://other.example.com/redirect?url=${encodeURIComponent(TARGET)}`;
      await channel.deliver(reply({ bodyFormat: 'MARKDOWN', body: `[Agenda](${other})` }));
      const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
      expect(parsed.html).toContain(`<a href="${other.replaceAll('&', '&amp;')}">Agenda</a>`);
    });

    it('sends the reply as written when the organization has no known panel', async () => {
      channel = new EmailReplyChannel({ mailboxes, mailbox: transport, settings, ledger, contexts: contexts(), clock, logger: new FakeAppLogger(), tenantId: () => TEST_TENANT_ID, panelOrigin: () => Promise.resolve(undefined) });
      expect((await channel.deliver(reply({ bodyFormat: 'MARKDOWN', body: `[Agenda](${viaPanel})` }))).kind).toBe('SENT');
      const parsed = await PostalMime.parse(sent[0]?.raw ?? '');
      expect(parsed.html).toContain(`<a href="${viaPanel}">Agenda</a>`);
    });
  });
});
