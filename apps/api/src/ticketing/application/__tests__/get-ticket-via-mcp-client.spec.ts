import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { GetTicket } from '../get-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/** ADR-0153 §2, §9: the MCP client of a reply reads in the agent's view and never in the customer's. */
describe('GetTicket of a reply written through an MCP client (ADR-0153)', () => {
  const setup = async () => {
    const clock = new FakeClock(new Date('2026-12-15T12:00:00.000Z'));
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const tickets = new InMemoryTicketRepository();
    const messages = new InMemoryMessageRepository();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          priority: 'NORMAL',
          topicId: null,
          externalId: null,
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null },
          firstMessageId: '00000000-0000-7000-8000-0000000000d1',
          firstMessageBody: 'My invoice is wrong',
          subject: 'Invoice',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    const ticketId = opened.id;
    const scheduled = expectOk(
      Message.scheduleReply(
        { ticketId, productId: PRODUCT, agentId: ADA, body: 'It is fixed.', bodyFormat: 'MARKDOWN', signature: null, senderName: 'Ada', sendAt: new Date('2026-12-15T12:01:00.000Z'), viaMcpClient: 'claude' },
        contexts.create({ actor: agent }),
      ),
    );
    expectOk(await messages.save(scheduled));
    // ADR-0156 §11: the notes of an agent, one through an assistant and one by hand.
    const viaNote = expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Checked the invoice.', bodyFormat: 'MARKDOWN', viaMcpClient: 'cursor' }, contexts.create({ actor: agent })));
    const ownNote = expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Called the customer.' }, contexts.create({ actor: agent })));
    expectOk(await messages.save(viaNote));
    expectOk(await messages.save(ownNote));
    return { get: new GetTicket(tickets, messages, statuses, new TicketAccessPolicy()), ticketId, replyId: scheduled.id, viaNoteId: viaNote.id, ownNoteId: ownNote.id };
  };

  it('tells the agent which MCP client wrote the reply', async () => {
    const { get, ticketId, replyId } = await setup();
    const view = expectOk(await get.execute({ actor: agent, ticketId }));
    if (view.viewer !== 'AGENT') throw new Error('an agent reads the agent view');
    expect(view.messages.find((message) => message.id === replyId)?.reply).toMatchObject({ status: 'SCHEDULED', viaMcpClient: 'claude' });
  });

  it('never tells the customer which MCP client wrote the reply', async () => {
    const { get, ticketId } = await setup();
    const view = expectOk(await get.execute({ actor: customer, ticketId }));
    expect(view.viewer).toBe('CONTACT');
    expect(JSON.stringify(view)).not.toMatch(/claude|cursor|viaMcpClient/i);
  });

  it('tells the agent which MCP client wrote a note, and nothing on a note written by hand (ADR-0156 §11)', async () => {
    const { get, ticketId, viaNoteId, ownNoteId } = await setup();
    const view = expectOk(await get.execute({ actor: agent, ticketId }));
    if (view.viewer !== 'AGENT') throw new Error('an agent reads the agent view');
    expect(view.messages.find((message) => message.id === viaNoteId)).toMatchObject({ visibility: 'INTERNAL', reply: null, viaMcpClient: 'cursor' });
    expect(view.messages.find((message) => message.id === ownNoteId)).not.toHaveProperty('viaMcpClient');
  });

  it('keeps the reply mark where it was: inside the reply, never on the message itself', async () => {
    const { get, ticketId, replyId } = await setup();
    const view = expectOk(await get.execute({ actor: agent, ticketId }));
    if (view.viewer !== 'AGENT') throw new Error('an agent reads the agent view');
    expect(view.messages.find((message) => message.id === replyId)).not.toHaveProperty('viaMcpClient');
  });
});
