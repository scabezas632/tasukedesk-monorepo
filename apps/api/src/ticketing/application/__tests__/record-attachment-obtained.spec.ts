import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Attachment, AttachmentLimits, ScanStatus } from '../../domain/attachment.js';
import { AttachmentType } from '../../domain/attachment-type.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { AttachmentNotFoundError, TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { RecordAttachmentObtained } from '../record-attachment-obtained.js';
import type { RecordAttachmentObtainedCommand } from '../record-attachment-obtained.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const MISSING = '00000000-0000-7000-8000-0000000000ff';

const viaClaude: RecordAttachmentObtainedCommand['actor'] = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM], viaMcpClient: 'claude' };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

// ADR-0157 §6: «{agente} obtuvo el adjunto «{archivo}» vía {cliente}» is one fact of the ticket's history, recorded by the call that delivers the link.
describe('RecordAttachmentObtained (ADR-0157 §6: the history tells which file left through an MCP client)', () => {
  const clock = new FakeClock(new Date('2026-12-16T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let attachments: InMemoryAttachmentRepository;
  let events: InMemoryEventRecorder;
  let ticketId: string;
  let otherTicketId: string;

  const record = () => new RecordAttachmentObtained({ tickets, messages, attachments, events, unitOfWork: new InMemoryUnitOfWork(), contexts });

  const openTicket = async (sequence: number): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'The export fails',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    return opened.id;
  };

  /** A file of Ada on `onTicket`, linked to a reply of that ticket unless `linked` is false (then it stays a pending upload). */
  const file = async (onTicket: string, filename: string, linked = true): Promise<Attachment> => {
    const attachment = expectOk(Attachment.upload({ id: ids.next(), ticketId: onTicket, agentId: ADA, filename, type: AttachmentType.PDF, size: 3, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: clock.now() }, AttachmentLimits.DEFAULTS));
    await attachments.add(attachment);
    if (!linked) return attachment;
    const note = expectOk(
      Message.scheduleReply({ ticketId: onTicket, productId: PRODUCT, agentId: ADA, body: '', signature: null, senderName: 'Ada', sendAt: clock.now(), attachmentIds: [attachment.id] }, contexts.create({ actor: viaClaude })),
    );
    expectOk(await messages.save(note));
    expectOk(attachment.linkTo(note.id, { ticketId: onTicket, agentId: ADA }));
    expect(await attachments.link(attachment)).toBe(true);
    return attachment;
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    attachments = new InMemoryAttachmentRepository();
    events = new InMemoryEventRecorder();
    ticketId = await openTicket(1042);
    otherTicketId = await openTicket(1043);
  });

  it('records one event with the file by id and its name, the agent as actor and the client who acted through', async () => {
    const attachment = await file(ticketId, 'crash-log.pdf');

    expectOk(await record().execute({ actor: viaClaude, ticketId, attachmentId: attachment.id }));

    expect(events.events.map((event) => [event.type, event.aggregateType, event.aggregateId, event.productId, event.actor, event.payload])).toEqual([
      ['ticketing.attachment-obtained', 'Ticket', ticketId, PRODUCT, { type: 'AGENT', id: ADA, viaMcpClient: 'claude' }, { ticketId, productId: PRODUCT, attachmentId: attachment.id, fileName: 'crash-log.pdf' }],
    ]);
  });

  it('writes the name as text an assistant reads: control and format characters become a space, as in get_ticket_conversation', async () => {
    const attachment = await file(ticketId, 'crash\u202Elog\u0000.pdf');

    expectOk(await record().execute({ actor: viaClaude, ticketId, attachmentId: attachment.id }));

    expect(events.events.map((event) => event.payload['fileName'])).toEqual(['crash log.pdf']);
  });

  it('refuses a file of another ticket: it is not found, and nothing is recorded', async () => {
    const elsewhere = await file(otherTicketId, 'invoice.pdf');

    expectErr(await record().execute({ actor: viaClaude, ticketId, attachmentId: elsewhere.id }), AttachmentNotFoundError);

    expect(events.events).toEqual([]);
  });

  it('refuses a file that is in no message (a pending upload), and nothing is recorded', async () => {
    const pending = await file(ticketId, 'draft.pdf', false);

    expectErr(await record().execute({ actor: viaClaude, ticketId, attachmentId: pending.id }), AttachmentNotFoundError);

    expect(events.events).toEqual([]);
  });

  it('refuses a file that does not exist', async () => {
    expectErr(await record().execute({ actor: viaClaude, ticketId, attachmentId: MISSING }), AttachmentNotFoundError);
    expect(events.events).toEqual([]);
  });

  it('refuses a ticket that does not exist, and a name nothing is left of', async () => {
    const attachment = await file(ticketId, 'crash-log.pdf');
    expectErr(await record().execute({ actor: viaClaude, ticketId: MISSING, attachmentId: attachment.id }), TicketNotFoundError);

    const blank = await file(ticketId, '\u200B\u200B');
    expectErr(await record().execute({ actor: viaClaude, ticketId, attachmentId: blank.id }), AttachmentNotFoundError);
    expect(events.events).toEqual([]);
  });
});
