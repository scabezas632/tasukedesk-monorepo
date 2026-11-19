import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Message } from '../message.js';
import type { EmailDetailsInput, ImportMessageInput, LinkMark } from '../message.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const LOGO = '00000000-0000-7000-8000-0000000000f2';
const MESSAGE = '00000000-0000-7000-8000-0000000000b1';

const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-19T12:00:00.000Z')), new FakeIdGenerator());
const system = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });
const email = (overrides: Partial<EmailDetailsInput> = {}): EmailDetailsInput => ({ messageId: 'CAF00@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], ...overrides });

/** The mark of `text` followed by `hidden` in `body`, as an intake measures it: the hidden span starts right after the text. */
const markOf = (body: string, text: string, hidden: string, href: string, from = 0): LinkMark => {
  const start = body.indexOf(text + hidden, from);
  return { start, length: text.length, hiddenStart: start + text.length, hiddenLength: hidden.length, href };
};

const RECOVERY = 'https://acme.example.com/recover?t=abc';
const HELP = 'http://help.example.com/';
const body = `Usa el enlace de recuperación <${RECOVERY}> o mira la ayuda\n<${HELP}>.`;
const recovery = markOf(body, 'enlace de recuperación', ` <${RECOVERY}>`, RECOVERY);
const help = markOf(body, 'ayuda', `\n<${HELP}>`, HELP);

const received = (links: readonly LinkMark[], text = body, attachmentIds: readonly string[] = [], overrides: Partial<EmailDetailsInput> = {}): Message =>
  expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: text, email: email({ ...overrides, links }), attachmentIds }, system()));

describe('the link marks of a message (ADR-0108 §4, §5)', () => {
  it('keeps the marks of an e-mail with the message, in body order, outside its e-mail details', () => {
    const snapshot = received([help, recovery]).toSnapshot();
    expect(snapshot.links).toEqual([recovery, help]);
    expect(snapshot.email).not.toHaveProperty('links');
    expect(body.slice(recovery.start, recovery.start + recovery.length)).toBe('enlace de recuperación');
  });

  it('keeps them on every path an e-mail takes: the opening message, a message on a discarded ticket and an e-mail note', () => {
    expect(expectOk(Message.openingMessage({ id: MESSAGE, ticketId: TICKET, contactId: JANE, body, email: email({ links: [recovery] }) }, system())).toSnapshot().links).toEqual([recovery]);
    expect(expectOk(Message.receivedOnDiscarded({ ticketId: TICKET, contactId: JANE, body, email: email({ links: [recovery] }) }, system())).toSnapshot().links).toEqual([recovery]);
    expect(expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: JANE, body, email: email({ links: [help] }) }, system())).toSnapshot().links).toEqual([help]);
  });

  it('has no field for a message without marks', () => {
    expect(received([]).toSnapshot()).not.toHaveProperty('links');
    expect(expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body }, system())).toSnapshot()).not.toHaveProperty('links');
  });

  it.each<[string, LinkMark]>([
    ['past the end of the body', { ...help, hiddenLength: body.length }],
    ['at a negative offset', { ...recovery, start: -1 }],
    ['that is not a whole offset', { ...recovery, length: 2.5 }],
    ['of a text of no length', { ...recovery, start: recovery.hiddenStart, length: 0 }],
    ['hiding nothing', { ...recovery, hiddenLength: 0 }],
    ['whose hidden part does not follow its text', { ...recovery, length: recovery.length - 1 }],
    ['whose hidden part is not the address in angle brackets', { ...recovery, hiddenLength: recovery.hiddenLength - 1 }],
    ['whose address is not the one written', { ...recovery, href: 'https://evil.example.com/' }],
  ])('drops a mark %s, keeps the message and the other marks', (_, mark) => {
    expect(received([mark, help]).toSnapshot().links).toEqual([help]);
  });

  it.each([['a relative', 'ayuda'], ['a javascript:', 'javascript:alert(1)'], ['a mailto:', 'mailto:a@b.c'], ['an ftp:', 'ftp://files.example.com/a']])('drops a mark to %s address', (_, href) => {
    const text = `Ver <${href}> y la ayuda <${HELP}>`;
    const kept = markOf(text, 'ayuda', ` <${HELP}>`, HELP);
    expect(received([markOf(text, 'Ver', ` <${href}>`, href), kept], text).toSnapshot().links).toEqual([kept]);
  });

  it('keeps a mark whose address is in square brackets, as an imported comment writes it', () => {
    const text = `Mira la guía [${HELP}] antes`;
    const guide = markOf(text, 'guía', ` [${HELP}]`, HELP);
    expect(received([guide], text).toSnapshot().links).toEqual([guide]);
  });

  it('drops a mark that overlaps the one before it', () => {
    const inner = markOf(body, 'recuperación', ` <${RECOVERY}>`, RECOVERY);
    expect(received([recovery, inner, help]).toSnapshot().links).toEqual([recovery, help]);
  });

  it('drops a mark that overlaps an inline image marker of the e-mail', () => {
    const text = `Mira [image: logo.png] <${HELP}> y la ayuda <${HELP}>`;
    const onMarker = markOf(text, '[image: logo.png]', ` <${HELP}>`, HELP);
    const kept = markOf(text, 'ayuda', ` <${HELP}>`, HELP);
    const logo = { start: text.indexOf('[image: logo.png]'), length: '[image: logo.png]'.length, attachmentId: LOGO };
    expect(received([onMarker, kept], text, [LOGO], { inlineImages: [logo] }).toSnapshot().links).toEqual([kept]);
  });

  it('keeps them through a stored snapshot', () => {
    const message = received([recovery, help]);
    expect(Message.fromSnapshot(message.toSnapshot()).toSnapshot().links).toEqual([recovery, help]);
  });

  describe('on an imported comment (ADR-0108 §5)', () => {
    const imported = (override: Partial<ImportMessageInput>): Message =>
      expectOk(Message.import({ ticketId: TICKET, visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body, createdAt: new Date('2025-01-01T00:00:00.000Z'), ...override }, system()));

    it('keeps the marks of a PLAIN comment', () => {
      expect(imported({ links: [recovery] }).toSnapshot().links).toEqual([recovery]);
    });

    it('drops every mark of a MARKDOWN comment, whose links are in its markdown', () => {
      expect(imported({ body: `[guía](${RECOVERY})`, bodyFormat: 'MARKDOWN', links: [{ start: 0, length: 4, hiddenStart: 4, hiddenLength: 1, href: RECOVERY }] }).toSnapshot()).not.toHaveProperty('links');
    });

    it('takes the marks a re-import computes, and forgets the old ones when the body changes', () => {
      const message = imported({ externalId: 'zendesk:1', links: [recovery] });
      expectOk(message.reimportBody({ body: `${body} `, bodyFormat: 'PLAIN', addedAttachmentIds: [] }));
      expect(message.toSnapshot()).not.toHaveProperty('links');
      const again = imported({ externalId: 'zendesk:2', links: [recovery] });
      expectOk(again.reimportBody({ body: `${body} `, bodyFormat: 'PLAIN', addedAttachmentIds: [], links: [help] }));
      expect(again.toSnapshot().links).toEqual([help]);
    });
  });

  describe('when stored text is cut (ADR-0072 §8)', () => {
    it('moves the marks after an expired image marker, and keeps those before it', () => {
      const text = `Ver ayuda <${HELP}>\n[image: logo.png]\nLa guía <${RECOVERY}>`;
      const first = markOf(text, 'ayuda', ` <${HELP}>`, HELP);
      const after = markOf(text, 'guía', ` <${RECOVERY}>`, RECOVERY);
      const logo = { start: text.indexOf('[image: logo.png]'), length: '[image: logo.png]'.length, attachmentId: LOGO };
      const message = received([first, after], text, [LOGO], { inlineImages: [logo] });
      expect(message.forgetFiles(new Set([LOGO]))).toBe('CHANGED');
      const { body: cut, links } = message.toSnapshot();
      expect(cut).toBe(`Ver ayuda <${HELP}>\nLa guía <${RECOVERY}>`);
      expect(links).toEqual([first, markOf(cut, 'guía', ` <${RECOVERY}>`, RECOVERY)]);
    });

    it('drops a mark whose text held a cut marker', () => {
      const text = `Hola\n[image: logo.png]\nMira [image: logo.png] <${HELP}>`;
      const logo = { start: text.indexOf('[image: logo.png]'), length: '[image: logo.png]'.length, attachmentId: LOGO };
      const onLabel = markOf(text, '[image: logo.png]', ` <${HELP}>`, HELP, logo.start + logo.length);
      const message = received([onLabel], text, [LOGO], { inlineImages: [logo] });
      expect(message.toSnapshot().links).toEqual([onLabel]);
      message.forgetFiles(new Set([LOGO]));
      expect(message.toSnapshot()).not.toHaveProperty('links');
      expect(message.toSnapshot().body).toBe(`Hola\nMira <${HELP}>`);
    });
  });

  it('a copy on another ticket says the address, as the stored body does (ADR-0108 §3)', () => {
    const message = received([recovery, help]);
    expect(message.bodyForCopy(new Set())).toBe(body);
    const copied = expectOk(Message.copyOf(message, { ticketId: OTHER_TICKET }, system()));
    expect(copied.toSnapshot().body).toBe(body);
    expect(copied.toSnapshot()).not.toHaveProperty('links');
  });
});
