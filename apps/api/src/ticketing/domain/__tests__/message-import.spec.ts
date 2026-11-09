import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Message } from '../message.js';
import type { ImportMessageInput } from '../message.js';
import { InvalidMessageDataError, InvalidMessageMarkdownError, ReplyDeliveryStateError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const WRITTEN = new Date('2025-03-02T09:30:00.000Z');
const IMPORTED_AT = new Date('2026-10-22T12:00:00.000Z');

const contexts = new DefaultDomainContextFactory(new FakeClock(IMPORTED_AT), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } });

const input = (override: Partial<ImportMessageInput> = {}): ImportMessageInput => ({
  ticketId: TICKET,
  visibility: 'PUBLIC',
  author: { type: 'CONTACT', id: CONTACT },
  body: 'It still fails',
  createdAt: WRITTEN,
  ...override,
});

const imported = (override: Partial<ImportMessageInput> = {}): Message => expectOk(Message.import(input(override), ctx()));

// ADR-0078 §2, §4, §7: an imported comment keeps its date, visibility and author, announces nothing and is never a reply waiting for delivery.
describe('Message.import (a comment brought from another help desk, ADR-0078)', () => {
  it('keeps the historic date, the visibility and the author, and nothing else rides along', () => {
    const message = imported();
    expect(message.toSnapshot()).toEqual({ id: message.id, version: 0, ticketId: TICKET, visibility: 'PUBLIC', author: { type: 'CONTACT', id: CONTACT }, body: 'It still fails', bodyFormat: 'PLAIN', createdAt: WRITTEN, reply: null, attachmentIds: [], importVersion: 2 });
  });

  it('says the id it had in the source help desk, and none for a message written here', () => {
    expect(imported({ externalId: 'zendesk:991' }).externalId).toBe('zendesk:991');
    expect(expectOk(Message.customerMessage({ ticketId: TICKET, productId: null, contactId: CONTACT, body: 'hi' }, ctx())).externalId).toBeUndefined();
  });

  it('records no event: no handler of a new message reacts to history', () => {
    expect(imported().peekEvents()).toEqual([]);
    expect(imported({ visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT } }).peekEvents()).toEqual([]);
  });

  it('is never a reply: it has no delivery to schedule or send', () => {
    const message = imported({ author: { type: 'AGENT', id: AGENT } });
    expect(message.deliveryStatus).toBeUndefined();
    expectErr(message.startSending(), ReplyDeliveryStateError);
  });

  it('keeps an internal note of an agent internal (golden rule 2)', () => {
    expect(imported({ visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT } }).toSnapshot()).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT } });
  });

  it('names an author it could not match by the display name only: never an actor, never an id (§4)', () => {
    const message = imported({ author: { type: 'IMPORTED', displayName: '  Former Agent  ' } });
    expect(message.toSnapshot().author).toEqual({ type: 'IMPORTED', displayName: 'Former Agent' });
    expect(message.authorId).toBeUndefined();
    expect(message.writtenByCustomerSince(WRITTEN)).toBe(false);
  });

  it('keeps the id of the source comment and the e-mail Message-IDs it was sent with, each once, in order (§2, §7)', () => {
    const message = imported({ externalId: ' 987654 ', knownMessageIds: ['a1@zendesk.example.com', 'b2@zendesk.example.com', 'a1@zendesk.example.com'] });
    expect(message.toSnapshot()).toMatchObject({ externalId: '987654', knownMessageIds: ['a1@zendesk.example.com', 'b2@zendesk.example.com'] });
    expect(Message.fromSnapshot(message.toSnapshot()).toSnapshot()).toMatchObject({ externalId: '987654', knownMessageIds: ['a1@zendesk.example.com', 'b2@zendesk.example.com'] });
  });

  // ADR-0105 §4: a comment that shows its inline images in place is MARKDOWN, checked as any body being written; anything else stays PLAIN.
  describe('a MARKDOWN body', () => {
    const FILE = '00000000-0000-7000-8000-0000000000f1';
    const OTHER = '00000000-0000-7000-8000-0000000000f2';

    it('keeps one that shows the files the message carries, still recording no event and never a reply', () => {
      const message = imported({ body: `Mira \\*esto\\*: ![captura](attachment:${FILE})`, bodyFormat: 'MARKDOWN', attachmentIds: [FILE] });
      expect(message.toSnapshot()).toMatchObject({ bodyFormat: 'MARKDOWN', body: `Mira \\*esto\\*: ![captura](attachment:${FILE})`, attachmentIds: [FILE] });
      expect(message.inlineReferences()).toEqual({ images: [FILE], files: [] });
      expect(message.peekEvents()).toEqual([]);
      expect(message.deliveryStatus).toBeUndefined();
    });

    it('is PLAIN unless the import says otherwise', () => {
      expect(imported({ body: `**x** ![y](attachment:${FILE})` }).bodyFormat).toBe('PLAIN');
    });

    it('refuses one that shows a file the message does not carry, or that is outside the subset, naming the rule only', () => {
      expect(expectErr(Message.import(input({ body: `![captura](attachment:${OTHER})`, bodyFormat: 'MARKDOWN', attachmentIds: [FILE] }), ctx()), InvalidMessageMarkdownError).reason).toBe('ATTACHMENT_NOT_LISTED');
      expect(expectErr(Message.import(input({ body: '<b>x</b>', bodyFormat: 'MARKDOWN' }), ctx()), InvalidMessageMarkdownError).reason).toBe('HTML_NOT_ALLOWED');
    });
  });

  it('leaves the Message-IDs out when there are none', () => {
    expect(imported({ knownMessageIds: [] }).toSnapshot()).not.toHaveProperty('knownMessageIds');
  });

  it('takes a comment written at the very instant of the import', () => {
    expect(imported({ createdAt: IMPORTED_AT }).toSnapshot().createdAt).toEqual(IMPORTED_AT);
  });

  it.each([
    ['a comment written after the import', { createdAt: new Date(IMPORTED_AT.getTime() + 1) }, 'createdAt'],
    ['an invalid date', { createdAt: new Date(Number.NaN) }, 'createdAt'],
    ['an unknown visibility', { visibility: 'PRIVATE' }, 'visibility'],
    ['an imported author without a name', { author: { type: 'IMPORTED', displayName: '   ' } }, 'author'],
    ['an imported author with a name of several lines', { author: { type: 'IMPORTED', displayName: 'Ada\nLovelace' } }, 'author'],
    ['an imported author with a name too long', { author: { type: 'IMPORTED', displayName: 'a'.repeat(201) } }, 'author'],
    ['a contact author that is not an id', { author: { type: 'CONTACT', id: 'jane@acme.example.com' } }, 'authorId'],
    ['a blank source comment id', { externalId: '  ' }, 'externalId'],
    ['a Message-ID with angle brackets', { knownMessageIds: ['<a1@zendesk.example.com>'] }, 'knownMessageIds'],
    ['a blank Message-ID', { knownMessageIds: [' '] }, 'knownMessageIds'],
    ['an empty body', { body: '  ' }, 'body'],
  ] as const)('refuses %s', (_, override, field) => {
    const error = expectErr(Message.import(input(override as Partial<ImportMessageInput>), ctx()), InvalidMessageDataError);
    expect(error.field).toBe(field);
  });
});
