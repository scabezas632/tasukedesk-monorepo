import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeCustomerReplyChannel } from '../../../../test/fakes/fake-customer-reply-channel.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { FILES } from '../../../../test/support/files.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Attachment, AttachmentLimits, ScanStatus } from '../../domain/attachment.js';
import type { AttachmentType } from '../../domain/attachment-type.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { DeliverReply, SCAN_WAIT_LIMIT_MS, UNAVAILABLE_CHANNEL_WAIT_MS } from '../deliver-reply.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const read = async (content: AsyncIterable<Uint8Array>): Promise<Buffer> => {
  const parts: Buffer[] = [];
  for await (const part of content) parts.push(Buffer.from(part));
  return Buffer.concat(parts);
};

/** SP-4 attaches the files of a reply to its e-mail: the delivery hands them to the channel, the reply's own only (ADR-0049, golden rule 2). */
describe('DeliverReply with the files of the reply (ADR-0049)', () => {
  const clock = new FakeClock(new Date('2026-10-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const adaCtx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] } });
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let attachments: InMemoryAttachmentRepository;
  let store: InMemoryAttachmentStore;
  let channel: FakeCustomerReplyChannel;
  let ticketId: string;

  const deliver = () => new DeliverReply({ tickets, messages, channel, contexts, logger: new FakeAppLogger(), attachments, store });
  /** A file uploaded by Ada on the ticket, with its bytes in the store. */
  const file = async (content: Buffer, filename: string, type: AttachmentType, scanStatus: ScanStatus = ScanStatus.NOT_SCANNED): Promise<Attachment> => {
    const id = ids.next();
    const stored = await store.put({ tenantId: TEST_TENANT_ID, attachmentId: id }, [content], { contentType: 'x' });
    const attachment = expectOk(Attachment.upload({ id, ticketId, agentId: ADA, filename, type, size: stored.size, sha256: stored.sha256, scanStatus, uploadedAt: clock.now() }, AttachmentLimits.DEFAULTS));
    await attachments.add(attachment);
    return attachment;
  };
  /** A reply with these files, linked as `ReplyToCustomer` links them. */
  const replyWith = async (files: readonly Attachment[]): Promise<string> => {
    const reply = expectOk(
      Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: '', signature: null, senderName: 'Ada · Acme', sendAt: clock.now(), attachmentIds: files.map((f) => f.id) }, adaCtx()),
    );
    expectOk(await messages.save(reply));
    for (const attachment of files) {
      expectOk(attachment.linkTo(reply.id, { ticketId, agentId: ADA }));
      expect(await attachments.link(attachment)).toBe(true);
    }
    return reply.id;
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    channel = new FakeCustomerReplyChannel();
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Duplicate charge',
        },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  });

  it('hands the channel each file of the reply in order, with its name, type, size, digest and a way to read its bytes', async () => {
    const pdf = await file(FILES.pdf, 'Cotización.pdf', 'pdf');
    const png = await file(FILES.png, 'captura.png', 'png');
    const messageId = await replyWith([png, pdf]);

    expect(await deliver().execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 })).toEqual({ kind: 'COMPLETED' });

    const handed = channel.handed[0]?.attachments ?? [];
    expect(handed.map(({ attachmentId, filename, contentType, size }) => ({ attachmentId, filename, contentType, size }))).toEqual([
      { attachmentId: png.id, filename: 'captura.png', contentType: 'image/png', size: FILES.png.length },
      { attachmentId: pdf.id, filename: 'Cotización.pdf', contentType: 'application/pdf', size: FILES.pdf.length },
    ]);
    expect(handed[1]?.sha256).toBe(pdf.toSnapshot().sha256);
    expect((await read(await (handed[1] as NonNullable<(typeof handed)[number]>).open())).equals(FILES.pdf)).toBe(true);
  });

  it('hands an empty list for a reply without files', async () => {
    const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Hola', signature: null, senderName: 'Ada', sendAt: clock.now() }, adaCtx()));
    expectOk(await messages.save(reply));
    await deliver().execute({ tenantId: TEST_TENANT_ID, messageId: reply.id, attempt: 1 });
    expect(channel.handed[0]?.attachments).toEqual([]);
  });

  it('waits, without spending an attempt, while the scanner is still at a file, and fails a reply whose file is infected (ADR-0049 §5)', async () => {
    const pending = await file(FILES.pdf, 'a.pdf', 'pdf');
    const messageId = await replyWith([pending]);
    // The scanner's verdict changed after the link (an adapter that scans asynchronously).
    await attachments.remove(pending.id);
    await attachments.add(Attachment.fromSnapshot({ ...pending.toSnapshot(), scanStatus: ScanStatus.PENDING }));
    expect(await deliver().execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 })).toEqual({ kind: 'DEFERRED', until: new Date(clock.now().getTime() + UNAVAILABLE_CHANNEL_WAIT_MS) });
    expect(channel.handed).toEqual([]);

    await attachments.remove(pending.id);
    await attachments.add(Attachment.fromSnapshot({ ...pending.toSnapshot(), scanStatus: ScanStatus.INFECTED }));
    expect(await deliver().execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 })).toEqual({ kind: 'COMPLETED' });
    expect((await messages.findById(messageId)).unwrap().toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'ATTACHMENTS_NOT_CLEARED' });
    expect(channel.handed).toEqual([]);
  });

  // ADR-0072 §8: a file of the reply whose retention ran out (a resend of an old reply) can never be sent: a permanent, explained failure, never a retry.
  it.each([
    ['claimed by the expiry', false],
    ['expired', true],
  ])('fails a reply whose file was %s with ATTACHMENTS_EXPIRED, without calling the channel', async (_, expired) => {
    const sent = await file(FILES.pdf, 'a.pdf', 'pdf');
    const messageId = await replyWith([sent]);
    expect(await attachments.claimForExpiry(sent.id)).toBe(true);
    if (expired) expect(await attachments.markExpired(sent.id, clock.now())).toBe(true);

    expect(await deliver().execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 })).toEqual({ kind: 'COMPLETED' });
    expect((await messages.findById(messageId)).unwrap().toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'ATTACHMENTS_EXPIRED' });
    expect(channel.handed).toEqual([]);
  });

  it('does not wait for the scanner forever: past the limit after the reply was due it fails with ATTACHMENTS_NOT_CLEARED, which the panel shows with a resend', async () => {
    const held = await file(FILES.pdf, 'a.pdf', 'pdf');
    const messageId = await replyWith([held]);
    await attachments.remove(held.id);
    await attachments.add(Attachment.fromSnapshot({ ...held.toSnapshot(), scanStatus: ScanStatus.PENDING }));
    const due = clock.now().getTime();

    clock.advance({ milliseconds: SCAN_WAIT_LIMIT_MS - 1 });
    expect((await deliver().execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 })).kind).toBe('DEFERRED');
    clock.advance({ milliseconds: 1 });
    expect(await deliver().execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 })).toEqual({ kind: 'COMPLETED' });
    expect((await messages.findById(messageId)).unwrap().toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'ATTACHMENTS_NOT_CLEARED' });
    expect(SCAN_WAIT_LIMIT_MS).toBe(60 * 60 * 1000);
    expect(clock.now().getTime() - due).toBe(SCAN_WAIT_LIMIT_MS);
  });
});
