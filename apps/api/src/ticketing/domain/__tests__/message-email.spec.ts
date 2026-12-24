import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Message } from '../message.js';
import type { EmailDetails } from '../message.js';
import { InvalidMessageDataError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const LOGO = '00000000-0000-7000-8000-0000000000f2';
const MESSAGE = '00000000-0000-7000-8000-0000000000b1';

const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-12T12:00:00.000Z')), new FakeIdGenerator());
const system = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });
const email = (overrides: Partial<EmailDetails> = {}): EmailDetails => ({ messageId: 'CAF00@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages: [], ...overrides });

describe('a message that came by e-mail (ADR-0048 §4, §6)', () => {
  it('keeps its Message-ID, whether its sender was authenticated, where the quote starts and the files it could not keep', () => {
    const body = 'Thanks!\n\nOn Monday, Ana wrote:\n> old';
    const details = email({ quoteStart: 9, senderAuthenticated: false, rejectedAttachments: [{ filename: 'setup.exe', size: 1200, reason: 'TYPE_NOT_ALLOWED' }] });
    const message = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body, email: details, attachmentIds: [FILE] }, system()));
    expect(message.toSnapshot()).toMatchObject({ body, email: details, attachmentIds: [FILE] });
    expect(message.emailMessageId).toBe('CAF00@mail.example.org');
    expect(message.pullEvents().map((event) => [event.type, event.payload])).toEqual([['ticketing.customer-message-added', { ticketId: TICKET, productId: PRODUCT, messageId: message.id, visibility: 'PUBLIC' }]]);
  });

  it('opens a ticket with the same details, and with only files and no text', () => {
    const opening = expectOk(Message.openingMessage({ id: MESSAGE, ticketId: TICKET, contactId: JANE, body: '', email: email(), attachmentIds: [FILE] }, system()));
    expect(opening.toSnapshot()).toMatchObject({ id: MESSAGE, body: '', email: email(), attachmentIds: [FILE] });
  });

  it('is stored on a discarded ticket without announcing itself (ADR-0035 §3: no notification)', () => {
    const stored = expectOk(Message.receivedOnDiscarded({ ticketId: TICKET, contactId: JANE, body: 'Hello?', email: email() }, system()));
    expect(stored.toSnapshot()).toMatchObject({ visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, email: email() });
    expect(stored.pullEvents()).toEqual([]);
  });

  it.each<[string, Partial<EmailDetails>]>([
    ['a blank Message-ID', { messageId: '  ' }],
    ['a Message-ID with angle brackets or blanks', { messageId: '<a b@c>' }],
    ['a Message-ID over 998 characters', { messageId: `${'a'.repeat(999)}@b` }],
    ['a quote that starts past the end of the body', { quoteStart: 99 }],
    ['a negative quote start', { quoteStart: -1 }],
    ['a rejected file without a name', { rejectedAttachments: [{ filename: '', size: 1, reason: 'TOO_LARGE' }] }],
  ])('refuses %s', (_, overrides) => {
    expect(expectErr(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: 'Hi', email: email(overrides) }, system()), InvalidMessageDataError).field).toBe('email');
  });

  it('a message of the panel or the widget carries no e-mail details', () => {
    expect(expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: 'Hi' }, system())).toSnapshot().email).toBeUndefined();
  });

  it('a delivered reply keeps the Message-ID it left with, so the customer\'s answer threads back by it', () => {
    const ctx = contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: JANE, tenantAdmin: false, memberships: [], teamIds: [] } });
    const reply = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: JANE, body: 'Done', signature: null, senderName: 'Ada', sendAt: ctx.now }, ctx));
    expectOk(reply.startSending());
    expectOk(reply.markDelivered(system(), { emailMessageId: 'IBU-1.abc@acme.example.com' }));
    expect(reply.emailMessageId).toBe('IBU-1.abc@acme.example.com');
    expect(reply.toSnapshot().email).toEqual({ messageId: 'IBU-1.abc@acme.example.com', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages: [] });
  });
});

describe('the signature and the inline images of an e-mail (ADR-0073 §1-2)', () => {
  const body = 'Hola\n\n-- \nJane\n[image: Logo]\n\nEl lun escribió:\n> hi';
  const signatureStart = body.indexOf('-- ');
  const quoteStart = body.indexOf('El lun');
  const logo = { start: body.indexOf('[image: Logo]'), length: '[image: Logo]'.length, attachmentId: LOGO };
  const received = (overrides: Partial<EmailDetails>, attachmentIds: readonly string[] = [FILE, LOGO]) =>
    expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body, email: email({ quoteStart, ...overrides }), attachmentIds }, system())).toSnapshot().email;

  it('keeps where the signature starts and each marker with the file it stands for', () => {
    expect(received({ signatureStart, inlineImages: [logo] })).toMatchObject({ quoteStart, signatureStart, inlineImages: [logo] });
  });

  it('reads details given without them (a message before ADR-0073) as no signature and no inline image', () => {
    const older = { messageId: 'CAF00@mail.example.org', senderAuthenticated: true, quoteStart, truncated: false, rejectedAttachments: [] };
    const message = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body, email: older }, system()));
    expect(message.toSnapshot().email).toMatchObject({ signatureStart: null, inlineImages: [] });
  });

  it.each<[string, Partial<EmailDetails>]>([
    ['a signature past the end of the body', { signatureStart: body.length }],
    ['a negative signature start', { signatureStart: -1 }],
    ['a signature that is not a whole offset', { signatureStart: 1.5 }],
    ['a signature that starts inside the quote', { signatureStart: quoteStart + 2 }],
    ['a signature that starts where the quote does', { signatureStart: quoteStart }],
  ])('drops %s, and keeps the message', (_, overrides) => {
    expect(received(overrides)).toMatchObject({ quoteStart, signatureStart: null });
  });

  it.each<[string, { start: number; length: number; attachmentId: string }]>([
    ['past the end of the body', { ...logo, start: body.length - 2 }],
    ['of no length', { ...logo, length: 0 }],
    ['at a negative offset', { ...logo, start: -1 }],
    ['of a file the message does not have', { ...logo, attachmentId: '00000000-0000-7000-8000-0000000000f9' }],
  ])('drops a marker %s, and keeps the others', (_, marker) => {
    expect(received({ signatureStart, inlineImages: [marker, logo] })).toMatchObject({ signatureStart, inlineImages: [logo] });
  });

  it('drops a marker that overlaps the one before it, and keeps them in body order', () => {
    const first = { start: 0, length: 4, attachmentId: FILE };
    const overlapping = { start: 2, length: 4, attachmentId: LOGO };
    expect(received({ inlineImages: [logo, overlapping, first] })?.inlineImages).toEqual([first, logo]);
  });

  it('drops every marker of a message without files', () => {
    expect(received({ inlineImages: [logo] }, [])?.inlineImages).toEqual([]);
  });

  describe('the text the customer wrote, without the signature (ADR-0073 §2: what Slack mirrors)', () => {
    const message = (overrides: Partial<EmailDetails> | undefined, text = body) =>
      expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: text, ...(overrides === undefined ? {} : { email: email(overrides) }) }, system()));

    it('leaves out everything from where the signature starts, and the blanks before it', () => {
      expect(message({ quoteStart, signatureStart }).textWithoutSignature()).toBe('Hola');
    });

    it('is the whole body of an e-mail without a detected signature, its quote included', () => {
      expect(message({ quoteStart }).textWithoutSignature()).toBe(body);
    });

    it('is the whole body of a message that did not come by e-mail', () => {
      expect(message(undefined, 'Hola\n\n-- \nJane').textWithoutSignature()).toBe('Hola\n\n-- \nJane');
    });

    it('is empty when the whole text is the signature', () => {
      expect(message({ signatureStart: 0 }, '-- \nJane').textWithoutSignature()).toBe('');
    });
  });

  describe('only what the customer wrote, without the quote nor the signature (ADR-0104 §4: what an assistant reads)', () => {
    const message = (overrides: Partial<EmailDetails> | undefined, text = body) =>
      expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: text, ...(overrides === undefined ? {} : { email: email(overrides) }) }, system()));

    it('cuts at the signature when it comes before the quote, and the blanks before it', () => {
      expect(message({ quoteStart, signatureStart }).textWithoutQuoteOrSignature()).toBe('Hola');
    });

    it('cuts at the quote of an e-mail without a detected signature', () => {
      expect(message({ quoteStart }).textWithoutQuoteOrSignature()).toBe('Hola\n\n-- \nJane\n[image: Logo]');
    });

    it('is the whole body of an e-mail with neither, and of a message that did not come by e-mail', () => {
      expect(message({}, 'Hola\n\n-- \nJane').textWithoutQuoteOrSignature()).toBe('Hola\n\n-- \nJane');
      expect(message(undefined, 'Hola\n\n-- \nJane').textWithoutQuoteOrSignature()).toBe('Hola\n\n-- \nJane');
    });
  });
});

describe('the messages an e-mail quotes (ADR-0167)', () => {
  const HISTORY = 'El lun, Ana escribió:\n> [image: Logo]\n> uno\n\nEl dom, Bo escribió:\n> dos';
  const chainAt = (body: string) => {
    const [first, second] = [body.indexOf('El lun'), body.indexOf('El dom')];
    return [
      { start: first, length: second - first, textStart: first + 22, depth: 1, author: { start: first + 8, length: 3 }, date: { start: first + 3, length: 3 } },
      { start: second, length: body.length - second, textStart: second + 21, depth: 1, author: { start: second + 8, length: 2 }, date: null },
    ];
  };
  const build = (body: string, overrides: Partial<EmailDetails> = {}) =>
    expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body, email: email({ quotedMessages: chainAt(body), ...overrides }), attachmentIds: [LOGO] }, system()));
  const REPLY = `Hola\n\n-- \nJane\n\n${HISTORY}`;

  it('keeps the marks that cover the body to its end, and a message without them says nothing', () => {
    expect(build(REPLY).toSnapshot().email?.quotedMessages).toEqual(chainAt(REPLY));
    expect(build(REPLY, { quotedMessages: [] }).toSnapshot().email).not.toHaveProperty('quotedMessages');
  });

  it.each<[string, (marks: ReturnType<typeof chainAt>) => unknown]>([
    ['one that ends before the body', ([first]) => [first]],
    ['a gap between two', ([first, second]) => [{ ...first, length: 5 }, second]],
    ['a text that starts outside its message', ([first, second]) => [{ ...first, textStart: 0 }, second]],
    ['an author outside its header', ([first, second]) => [{ ...first, author: { start: 0, length: 4 } }, second]],
    ['an offset that is not a whole number', ([first, second]) => [first, { ...second, start: 1.5 }]],
    ['something that is not a list', () => 'chain'],
  ])('drops them all with %s, never the message (§5)', (_, broken) => {
    const message = build(REPLY, { quotedMessages: broken(chainAt(REPLY)) as EmailDetails['quotedMessages'] & object });
    expect(message.toSnapshot()).toMatchObject({ body: REPLY });
    expect(message.toSnapshot().email).not.toHaveProperty('quotedMessages');
  });

  it('drops a signature that starts inside them', () => {
    expect(build(REPLY, { signatureStart: REPLY.indexOf('> uno') }).toSnapshot().email?.signatureStart).toBeNull();
  });

  it('leaves the history of a reply out of what leaves the ticket (§4)', () => {
    const quoteStart = REPLY.indexOf('El lun');
    expect(build(REPLY, { quoteStart }).textWithoutSignature()).toBe('Hola\n\n-- \nJane');
    expect(build(REPLY, { quoteStart, signatureStart: 6 }).textWithoutSignature()).toBe('Hola');
    expect(build(REPLY, { quoteStart, signatureStart: 6 }).textWithoutQuoteOrSignature()).toBe('Hola');
  });

  it('keeps for Slack the answers written between the lines of a quote above the history (§4)', () => {
    const answered = `Buenas\n\n> ¿Qué error sale?\nSale el error 500 al guardar.\n\n${HISTORY}`;
    const message = build(answered, { quoteStart: answered.indexOf('> ¿') });
    expect(message.textWithoutSignature()).toBe('Buenas\n\n> ¿Qué error sale?\nSale el error 500 al guardar.');
    expect(message.textWithoutQuoteOrSignature()).toBe('Buenas');
  });

  it('keeps what a forward brings although its quote starts with it, for whom it was not cut before (§4)', () => {
    const quoteStart = REPLY.indexOf('El lun');
    const message = build(REPLY, { quoteStart, signatureStart: 6, forwardsQuoted: true });
    expect(message.textWithoutSignature()).toBe(`Hola\n\n${HISTORY}`);
    expect(message.textWithoutQuoteOrSignature()).toBe('Hola');
    expect(build(REPLY, { quotedMessages: [], forwardsQuoted: true }).toSnapshot().email).not.toHaveProperty('forwardsQuoted');
  });

  it('keeps what a forward brings, without the signature before it (§4)', () => {
    const forwarded = `Hola\n\n${HISTORY}`;
    expect(build(REPLY, { signatureStart: 6, forwardsQuoted: true }).textWithoutSignature()).toBe(forwarded);
    expect(build(REPLY, { signatureStart: 6, forwardsQuoted: true }).textWithoutQuoteOrSignature()).toBe(forwarded);
    expect(build(REPLY, { forwardsQuoted: true }).textWithoutQuoteOrSignature()).toBe(REPLY);
  });

  it('moves with the text when a file of the body expires', () => {
    const start = REPLY.indexOf('[image: Logo]');
    const message = build(REPLY, { inlineImages: [{ start, length: 13, attachmentId: LOGO }] });
    expect(message.forgetFiles(new Set([LOGO]))).toBe('CHANGED');
    const { body, email: details } = message.toSnapshot();
    expect(body).toBe(REPLY.replace('> [image: Logo]\n', ''));
    expect(details?.quotedMessages).toEqual(chainAt(body));
  });
});
