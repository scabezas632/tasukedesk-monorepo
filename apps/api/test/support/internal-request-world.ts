import { DefaultDomainContextFactory } from '../../src/shared/kernel/domain-context.js';
import type { ActorRef, ProductRole } from '../../src/shared/kernel/actor-ref.js';
import { StatusCategory } from '../../src/shared/kernel/status-category.js';
import { ScanStatus } from '../../src/shared/kernel/attachment-file.js';
import { Attachment, AttachmentLimits } from '../../src/ticketing/domain/attachment.js';
import { AttachmentType } from '../../src/ticketing/domain/attachment-type.js';
import { Message } from '../../src/ticketing/domain/message.js';
import { Ticket } from '../../src/ticketing/domain/ticket.js';
import { TicketDependency } from '../../src/ticketing/domain/ticket-dependency.js';
import { TicketNumber } from '../../src/ticketing/domain/ticket-number.js';
import { FakeClock } from '../fakes/fake-clock.js';
import { FakeIdGenerator } from '../fakes/fake-id-generator.js';
import { FakeAgentDirectory, FakeReplySettingsDirectory, FakeStatusDirectory, FakeWorkflowDirectory } from '../fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../in-memory/in-memory-attachment.store.js';
import { InMemoryMessageRepository } from '../in-memory/in-memory-message.repository.js';
import { InMemoryTicketDependencyRepository } from '../in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketRepository } from '../in-memory/in-memory-ticket.repository.js';
import { expectOk } from './result.js';
import { TEST_TENANT_ID } from './tenant.js';

export const ORIGIN_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
export const TI = '00000000-0000-7000-8000-0000000000bb';
export const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
export const TI_DESK = '00000000-0000-7000-8000-0000000000b2';
export const ORIGIN_OPEN = '00000000-0000-7000-8000-0000000000c1';
export const TI_NEW = '00000000-0000-7000-8000-0000000000c3';
export const TI_OPEN = '00000000-0000-7000-8000-0000000000c4';
export const TI_WAITING = '00000000-0000-7000-8000-0000000000c5';
export const TI_SOLVED = '00000000-0000-7000-8000-0000000000c6';
export const TI_CLOSED = '00000000-0000-7000-8000-0000000000c7';
export const JANE = '00000000-0000-7000-8000-0000000000c9';
export const ADA_CONTACT = '00000000-0000-7000-8000-0000000000ca';
export const ADA = '00000000-0000-7000-8000-0000000000e1';
export const SAM = '00000000-0000-7000-8000-0000000000e2';
export const BOB = '00000000-0000-7000-8000-0000000000e3';
export const OUTSIDER = '00000000-0000-7000-8000-0000000000e4';
export const DESCRIPTION = 'The VPN of the billing office is down since 9:00';
export const TI_NOTE = 'Canary TI note: the firewall vendor owes us a patch';
export const TI_REPLY = 'Which office exactly?';
export const TI_DRAFT = 'Canary scheduled reply that was never sent';
export const CUSTOMER_BODY = 'Canary: my card ends in 4242';

export const agent = (agentId: string, memberships: ReadonlyArray<{ productId: string; role: ProductRole }>, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: [...memberships],
  teamIds,
});
/** The help desk agent who opened the request, a supervisor of the origin product, an agent of TI, and an agent with no role in either. */
export const ada = agent(ADA, [{ productId: ORIGIN_PRODUCT, role: 'AGENT' }], [HELP_DESK]);
export const sam = agent(SAM, [{ productId: ORIGIN_PRODUCT, role: 'SUPERVISOR' }], []);
export const bob = agent(BOB, [{ productId: TI, role: 'AGENT' }], [TI_DESK]);
export const outsider = agent(OUTSIDER, [], []);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: ORIGIN_PRODUCT, companyScope: false };

/**
 * An internal request opened as `OpenInternalRequest` leaves it (ADR-0110 §2): a customer's origin ticket, a dependent INTERNAL ticket in TI whose requester is
 * Ada's contact and whose first message is her description, and the dependency. On the dependent ticket TI left an internal note, a reply that was delivered and
 * one still scheduled: only the description and the delivered reply are its public conversation.
 */
export async function internalRequestWorld() {
  const clock = new FakeClock(new Date('2026-11-13T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const tickets = new InMemoryTicketRepository();
  const messages = new InMemoryMessageRepository();
  const dependencies = new InMemoryTicketDependencyRepository();
  const attachments = new InMemoryAttachmentRepository();
  const store = new InMemoryAttachmentStore();
  const statuses = new FakeStatusDirectory();
  statuses.set(ORIGIN_PRODUCT, ORIGIN_OPEN, StatusCategory.OPEN);
  statuses.set(TI, TI_NEW, StatusCategory.NEW);
  statuses.setReopen(TI, TI_OPEN);
  statuses.set(TI, TI_WAITING, StatusCategory.WAITING_CUSTOMER);
  statuses.set(TI, TI_SOLVED, StatusCategory.SOLVED);
  statuses.set(TI, TI_CLOSED, StatusCategory.CLOSED);
  const workflows = new FakeWorkflowDirectory();
  workflows.reference(TI, 1, TI_OPEN);
  const agents = new FakeAgentDirectory();
  agents.set(ADA, 'Ada Lovelace');
  agents.set(SAM, 'Sam Supervisor');
  agents.set(BOB, 'Bob Builder');
  const products = new FakeReplySettingsDirectory();
  products.set(ORIGIN_PRODUCT, 'Implementaciones');
  products.set(TI, 'TI');

  const fromCustomer = contexts.create({ actor: customer });
  const originFirst = ids.next();
  const origin = expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('IMP', 214)),
        productId: ORIGIN_PRODUCT,
        ownerTeamId: HELP_DESK,
        statusId: ORIGIN_OPEN,
        workflowVersion: 1,
        source: 'WEB',
        contactId: JANE,
        contact: { displayName: 'Jane Canary', email: 'jane.canary@acme.example.com', companyId: null },
        firstMessageId: originFirst,
        firstMessageBody: CUSTOMER_BODY,
        subject: 'Canary subject of the customer',
      },
      fromCustomer,
    ),
  );
  expectOk(await tickets.save(origin));
  expectOk(await messages.save(expectOk(Message.openingMessage({ id: originFirst, ticketId: origin.id, contactId: JANE, body: CUSTOMER_BODY }, fromCustomer))));

  const byAda = contexts.create({ actor: ada });
  const dependentFirst = ids.next();
  const dependent = expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('TI', 7)),
        productId: TI,
        ownerTeamId: TI_DESK,
        statusId: TI_NEW,
        workflowVersion: 1,
        source: 'INTERNAL',
        contactId: ADA_CONTACT,
        contact: { displayName: 'Ada Lovelace', email: 'ada@org.example.com', companyId: null },
        firstMessageId: dependentFirst,
        firstMessageBody: DESCRIPTION,
        subject: 'VPN down',
      },
      byAda,
    ),
  );
  expectOk(await tickets.save(dependent));
  expectOk(await messages.save(expectOk(Message.openingMessage({ id: dependentFirst, ticketId: dependent.id, contactId: ADA_CONTACT, body: DESCRIPTION, writtenByAgentId: ADA }, byAda))));
  expectOk(await dependencies.save(expectOk(TicketDependency.open({ originTicketId: origin.id, originProductId: ORIGIN_PRODUCT, dependentTicketId: dependent.id, dependentProductId: TI, openedBy: ADA }, byAda))));

  clock.advance({ minutes: 5 });
  const byBob = contexts.create({ actor: bob });
  expectOk(await messages.save(expectOk(Message.internalNote({ ticketId: dependent.id, productId: TI, agentId: BOB, body: TI_NOTE }, byBob))));
  const reply = (body: string): Message => expectOk(Message.scheduleReply({ ticketId: dependent.id, productId: TI, agentId: BOB, body, signature: null, senderName: 'TI', sendAt: clock.now() }, byBob));
  const delivered = reply(TI_REPLY);
  expectOk(delivered.startSending());
  expectOk(delivered.markDelivered(byBob));
  expectOk(await messages.save(delivered));
  expectOk(await messages.save(reply(TI_DRAFT)));
  tickets.outbox.length = 0;
  messages.outbox.length = 0;
  dependencies.outbox.length = 0;

  /** Moves a ticket to a status, as a test arranges it (the workflow is the use case's, not the aggregate's). */
  const moveTo = async (ticketId: string, statusId: string, statusCategory: StatusCategory): Promise<void> => {
    const ticket = (await tickets.findById(ticketId)).unwrap();
    expectOk(ticket.transitionTo({ statusId, statusCategory }, byBob));
    expectOk(await tickets.save(ticket));
    tickets.outbox.length = 0;
  };
  /** Assigns the origin ticket (null: leaves it unassigned). */
  const assignOrigin = async (agentId: string | null): Promise<void> => {
    const ticket = (await tickets.findById(origin.id)).unwrap();
    expectOk(agentId === null ? ticket.unassign(StatusCategory.OPEN, byAda) : ticket.assign(agentId, StatusCategory.OPEN, byAda));
    expectOk(await tickets.save(ticket));
    tickets.outbox.length = 0;
  };

  /**
   * A file joined to a message of a ticket as it is stored once its message is written (`LINKED`), with its bytes in the store: what a test of who reads the
   * files of a conversation arranges. The message is created by `write` with the file's id and saved here.
   */
  const fileOn = async (
    ticketId: string,
    write: (attachmentIds: readonly string[]) => Message,
    options: { readonly filename?: string; readonly content?: Buffer; readonly scanStatus?: ScanStatus; readonly derived?: boolean } = {},
  ): Promise<{ readonly attachmentId: string; readonly message: Message }> => {
    const content = options.content ?? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const attachmentId = ids.next();
    const message = write([attachmentId]);
    const file = expectOk(
      Attachment.received(
        { id: attachmentId, ticketId, messageId: message.id, contactId: ADA_CONTACT, filename: options.filename ?? 'screenshot.png', type: AttachmentType.PNG, size: content.length, sha256: 'a'.repeat(64), scanStatus: options.scanStatus ?? ScanStatus.CLEAN, receivedAt: clock.now(), derived: options.derived ?? false },
        AttachmentLimits.DEFAULTS,
      ),
    );
    await attachments.add(file);
    await store.put({ tenantId: TEST_TENANT_ID, attachmentId }, [content]);
    expectOk(await messages.save(message));
    messages.outbox.length = 0;
    return { attachmentId, message };
  };
  /** A reply of TI on the dependent ticket, delivered unless `sent` is false. */
  const tiReply = (body: string, attachmentIds: readonly string[], sent = true, bodyFormat: 'PLAIN' | 'MARKDOWN' = 'PLAIN'): Message => {
    const message = expectOk(Message.scheduleReply({ ticketId: dependent.id, productId: TI, agentId: BOB, body, bodyFormat, signature: null, senderName: 'TI', sendAt: clock.now(), attachmentIds }, byBob));
    if (sent) {
      expectOk(message.startSending());
      expectOk(message.markDelivered(byBob));
    }
    return message;
  };
  /** An internal note of TI on the dependent ticket. */
  const tiNote = (body: string, attachmentIds: readonly string[]): Message => expectOk(Message.internalNote({ ticketId: dependent.id, productId: TI, agentId: BOB, body, attachmentIds }, byBob));

  return { clock, ids, contexts, tickets, messages, dependencies, attachments, store, statuses, workflows, agents, products, originId: origin.id, dependentId: dependent.id, moveTo, assignOrigin, fileOn, tiReply, tiNote };
}
