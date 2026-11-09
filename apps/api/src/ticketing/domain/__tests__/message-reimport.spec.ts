import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { IMPORTER_VERSION, MAX_MESSAGE_BODY, Message } from '../message.js';
import type { ImportMessageInput, MessageSnapshot } from '../message.js';
import { InvalidMessageDataError, InvalidMessageMarkdownError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OLD_FILE = '00000000-0000-7000-8000-0000000000f1';
const IMAGE = '00000000-0000-7000-8000-0000000000f2';
const OTHER_IMAGE = '00000000-0000-7000-8000-0000000000f3';
const WRITTEN = new Date('2025-03-02T09:30:00.000Z');
const NOW = new Date('2026-11-09T12:00:00.000Z');

const contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } });

const input = (override: Partial<ImportMessageInput> = {}): ImportMessageInput => ({
  ticketId: TICKET,
  visibility: 'PUBLIC',
  author: { type: 'CONTACT', id: CONTACT },
  body: 'It   still\n\n\n\nfails',
  createdAt: WRITTEN,
  externalId: 'zendesk:991',
  knownMessageIds: ['zd-991@acme.zendesk.com'],
  attachmentIds: [OLD_FILE],
  ...override,
});

/** A comment imported before ADR-0105, as the store holds it: no importer version. */
const importedBefore = (override: Partial<ImportMessageInput> = {}): Message => {
  const snapshot = expectOk(Message.import(input(override), ctx())).toSnapshot();
  delete snapshot.importVersion;
  return Message.fromSnapshot({ ...snapshot, version: 3 });
};

const markdown = `It still fails\n\n![Captura](attachment:${IMAGE})`;

// ADR-0106 §4: a message keeps the version of the importer that wrote its body, so a re-sync takes it once.
describe('the importer version of a message (ADR-0106 §4)', () => {
  it('is the current one for a comment imported now, and stored with it', () => {
    const message = expectOk(Message.import(input(), ctx()));
    expect(IMPORTER_VERSION).toBe(2);
    expect(message.importVersion).toBe(IMPORTER_VERSION);
    expect(message.toSnapshot().importVersion).toBe(IMPORTER_VERSION);
  });

  it('is the first one for an imported message stored without it, and none for a message written here', () => {
    expect(importedBefore().importVersion).toBe(1);
    expect(expectOk(Message.customerMessage({ ticketId: TICKET, productId: null, contactId: CONTACT, body: 'hi' }, ctx())).importVersion).toBeUndefined();
  });
});

// ADR-0106 §3, §6: the body of an imported comment is written again as a new import would write it, silently.
describe('Message.reimportBody (ADR-0106 §3)', () => {
  it('writes the new body, its format and the images added, keeping who wrote it, when, its visibility and its Message-IDs, and records no event', () => {
    const message = importedBefore({ visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT } });
    const before = message.toSnapshot();

    expect(expectOk(message.reimportBody({ body: markdown, bodyFormat: 'MARKDOWN', addedAttachmentIds: [IMAGE] }))).toBe('CHANGED');

    const after = message.toSnapshot();
    expect(after).toEqual<MessageSnapshot>({ ...before, body: markdown, bodyFormat: 'MARKDOWN', attachmentIds: [OLD_FILE, IMAGE], importVersion: IMPORTER_VERSION });
    expect(after).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, createdAt: WRITTEN, knownMessageIds: ['zd-991@acme.zendesk.com'], externalId: 'zendesk:991', version: 3 });
    expect(message.peekEvents()).toEqual([]);
  });

  it('derives the search form again from the new body', () => {
    const message = importedBefore();
    expect(message.searchText()).toBe('It   still\n\n\n\nfails');
    expectOk(message.reimportBody({ body: markdown, bodyFormat: 'MARKDOWN', addedAttachmentIds: [IMAGE] }));
    expect(message.searchText()).not.toContain('\n\n\n');
    expect(message.searchText()).toContain('Captura');
  });

  it('appends an image once, never one the message already has', () => {
    const message = importedBefore();
    expectOk(message.reimportBody({ body: markdown, bodyFormat: 'MARKDOWN', addedAttachmentIds: [IMAGE, OLD_FILE, IMAGE] }));
    expect(message.attachmentIds).toEqual([OLD_FILE, IMAGE]);
  });

  it('changes nothing when the body, the format and the files are the same, and still takes the current version, so it is not taken again', () => {
    const message = importedBefore();
    const before = message.toSnapshot();
    expect(expectOk(message.reimportBody({ body: before.body, bodyFormat: 'PLAIN', addedAttachmentIds: [] }))).toBe('UNCHANGED');
    expect(message.toSnapshot()).toEqual({ ...before, importVersion: IMPORTER_VERSION });
    expect(message.importVersion).toBe(IMPORTER_VERSION);
  });

  it.each([
    ['a message written here', () => expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'Written here' }, ctx()))],
    ['a reply to the customer', () => expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Our reply', signature: null, senderName: 'Ada', sendAt: NOW }, ctx()))],
  ])('refuses %s: only an imported comment is written again', (_, build) => {
    const message = build();
    const before = message.toSnapshot();
    expect(expectErr(message.reimportBody({ body: 'New', bodyFormat: 'PLAIN', addedAttachmentIds: [] }), InvalidMessageDataError).field).toBe('externalId');
    expect(message.toSnapshot()).toEqual(before);
  });

  it('refuses a markdown body that references a file the message would not have, changing nothing', () => {
    const message = importedBefore();
    const before = message.toSnapshot();
    expectErr(message.reimportBody({ body: `![x](attachment:${OTHER_IMAGE})`, bodyFormat: 'MARKDOWN', addedAttachmentIds: [IMAGE] }), InvalidMessageMarkdownError);
    expect(message.toSnapshot()).toEqual(before);
  });

  it.each([
    ['a plain body over the limit of a plain body', 'x'.repeat(MAX_MESSAGE_BODY + 1), 'PLAIN' as const, [] as string[], [OLD_FILE]],
    ['an empty body without files', '  ', 'PLAIN' as const, [] as string[], [] as string[]],
    ['an id that is not one', 'New', 'PLAIN' as const, ['not-an-id'], [OLD_FILE]],
  ])('refuses %s, changing nothing', (_, body, bodyFormat, addedAttachmentIds, attachmentIds) => {
    const message = importedBefore({ attachmentIds });
    const before = message.toSnapshot();
    expectErr(message.reimportBody({ body, bodyFormat, addedAttachmentIds }), InvalidMessageDataError);
    expect(message.toSnapshot()).toEqual(before);
  });
});
