import { beforeEach, describe, expect, it } from 'vitest';
import { ada, ADA_CONTACT, bob, internalRequestWorld, JANE, outsider, sam } from '../../../../test/support/internal-request-world.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { Message } from '../../domain/message.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError, TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { OpenInternalRequestAttachment } from '../open-internal-request-attachment.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { freezeTicket, officer } from '../../../../test/support/frozen-data.js';

const read = async (content: AsyncIterable<Uint8Array>): Promise<Buffer> => {
  const parts: Buffer[] = [];
  for await (const part of content) parts.push(Buffer.from(part));
  return Buffer.concat(parts);
};

describe('OpenInternalRequestAttachment (ADR-0110 §5: the files of the request conversation, for whoever reads the origin ticket)', () => {
  let w: Awaited<ReturnType<typeof internalRequestWorld>>;
  let open: OpenInternalRequestAttachment;

  beforeEach(async () => {
    w = await internalRequestWorld();
    open = new OpenInternalRequestAttachment({ tickets: w.tickets, messages: w.messages, dependencies: w.dependencies, attachments: w.attachments, store: w.store, access: new TicketAccessPolicy() });
  });

  const query = (attachmentId: string, actor = ada, dependentTicketId = w.dependentId) => ({ actor, originTicketId: w.originId, dependentTicketId, attachmentId });

  it.each([
    ['the opener', ada],
    ['a supervisor of the origin with no role in the other product', sam],
  ])('hands %s the file of a reply the other product sent, with its bytes and as an image it may preview', async (_, actor) => {
    const content = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
    const { attachmentId } = await w.fileOn(w.dependentId, (ids) => w.tiReply('See the screenshot', ids), { filename: 'vpn-error.png', content });
    const file = expectOk(await open.execute({ ...query(attachmentId, actor), originTicketId: w.originId.toUpperCase() }));
    expect([file.filename, file.contentType, file.size, file.inlinable]).toEqual(['vpn-error.png', 'image/png', content.length, true]);
    expect(await read(file.content)).toEqual(content);
  });

  // ADR-0191 §5
  it.each(['originId', 'dependentId'] as const)('hands no file over while the data of the %s are frozen, except to the privacy officer', async (frozen) => {
    const { attachmentId } = await w.fileOn(w.dependentId, (ids) => w.tiReply('See the screenshot', ids));
    await freezeTicket(w.tickets, w[frozen]);
    expectErr(await open.execute(query(attachmentId)), AttachmentNotFoundError);
    expect(expectOk(await open.execute(query(attachmentId, officer(ada)))).filename).toBe('screenshot.png');
  });

  it('hands over the file of a message the requester side wrote', async () => {
    const ctx = w.contexts.create({ actor: ada });
    const { attachmentId } = await w.fileOn(w.dependentId, (ids) => expectOk(Message.customerMessage({ ticketId: w.dependentId, productId: null, contactId: ADA_CONTACT, body: 'The log', writtenByAgentId: ada.type === 'AGENT' ? ada.agentId : '', attachmentIds: ids }, ctx)));
    expect(expectOk(await open.execute(query(attachmentId))).filename).toBe('screenshot.png');
  });

  it.each([
    ['an agent of the other product who does not read the origin', bob],
    ['an agent with no role', outsider],
  ])('answers "not found" to %s', async (_, actor) => {
    const { attachmentId } = await w.fileOn(w.dependentId, (ids) => w.tiReply('See the screenshot', ids));
    expectErr(await open.execute(query(attachmentId, actor)), TicketNotFoundError);
  });

  it('answers "not found" for a ticket that is not a dependency of the origin, even one the reader reads', async () => {
    const ctx = w.contexts.create({ actor: ada });
    const { attachmentId } = await w.fileOn(w.originId, (ids) => expectOk(Message.customerMessage({ ticketId: w.originId, productId: null, contactId: JANE, body: 'My file', attachmentIds: ids }, ctx)));
    expectErr(await open.execute(query(attachmentId, ada, w.originId)), TicketNotFoundError);
    expectErr(await open.execute(query(attachmentId, ada, 'not-an-id')), TicketNotFoundError);
  });

  it('answers "not found" for a file of another ticket asked through the dependency, and for an unknown one', async () => {
    const ctx = w.contexts.create({ actor: ada });
    const { attachmentId } = await w.fileOn(w.originId, (ids) => expectOk(Message.customerMessage({ ticketId: w.originId, productId: null, contactId: JANE, body: 'My file', attachmentIds: ids }, ctx)));
    expectErr(await open.execute(query(attachmentId)), AttachmentNotFoundError);
    expectErr(await open.execute(query('00000000-0000-7000-8000-00000000ffff')), AttachmentNotFoundError);
  });

  it('answers "not found" for the file of a note, of a reply never sent, a derived one and one of a copy of the origin (golden rules 2 and 4, ADR-0125 §1)', async () => {
    const noted = await w.fileOn(w.dependentId, (ids) => w.tiNote('Internal', ids));
    const unsent = await w.fileOn(w.dependentId, (ids) => w.tiReply('Scheduled', ids, false));
    const derived = await w.fileOn(w.dependentId, (ids) => w.tiReply('With the original', ids), { derived: true });
    const ctx = w.contexts.create({ actor: ada });
    const source = await w.fileOn(w.originId, (ids) => expectOk(Message.customerMessage({ ticketId: w.originId, productId: null, contactId: JANE, body: 'My file', attachmentIds: ids }, ctx)));
    const copied = await w.fileOn(w.dependentId, (ids) => expectOk(Message.copyOf(source.message, { ticketId: w.dependentId, attachmentIds: ids }, ctx)));
    for (const { attachmentId } of [noted, unsent, derived, copied]) expectErr(await open.execute(query(attachmentId)), AttachmentNotFoundError);
  });

  it('answers 409 for a file the scanner holds back and 410 for one whose retention ran out', async () => {
    const held = await w.fileOn(w.dependentId, (ids) => w.tiReply('Being scanned', ids), { scanStatus: 'PENDING' });
    expectErr(await open.execute(query(held.attachmentId)), AttachmentNotAvailableError);
    const expired = await w.fileOn(w.dependentId, (ids) => w.tiReply('Old', ids));
    expect(await w.attachments.claimForExpiry(expired.attachmentId)).toBe(true);
    expect(await w.attachments.markExpired(expired.attachmentId, w.clock.now())).toBe(true);
    expectErr(await open.execute(query(expired.attachmentId)), AttachmentExpiredError);
  });
});
