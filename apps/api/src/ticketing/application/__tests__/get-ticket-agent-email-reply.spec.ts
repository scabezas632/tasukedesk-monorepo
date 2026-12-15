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

const ANSWER = 'It is fixed.';
const SIGNATURE = '-- \nAda, support';
const QUOTE = 'On Monday Jane wrote:\n> My invoice is wrong';
const BODY = `${ANSWER}\n\n${SIGNATURE}\n\n${QUOTE}`;

const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/** ADR-0150 §5: how the agent's own e-mail in the thread of a ticket reads in each view. */
describe('GetTicket of an agent\'s e-mail reply (ADR-0150 §5)', () => {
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
    const ada = contexts.create({ actor: agent });
    const email = { messageId: 'ada-1@mail.example.org', senderAuthenticated: true, quoteStart: BODY.indexOf(QUOTE), signatureStart: BODY.indexOf(SIGNATURE), truncated: false, rejectedAttachments: [] };
    const sent = expectOk(Message.agentEmailReply({ ticketId, productId: PRODUCT, agentId: ADA, body: BODY, email, senderName: 'Ada', deliveredCc: [] }, ada));
    expectOk(await messages.save(sent));
    return { get: new GetTicket(tickets, messages, statuses, new TicketAccessPolicy()), ticketId, replyId: sent.id };
  };

  it('tells the agent the reply came from their e-mail and gives its e-mail details, so the panel folds the quoted history', async () => {
    const { get, ticketId, replyId } = await setup();
    const view = expectOk(await get.execute({ actor: agent, ticketId }));
    if (view.viewer !== 'AGENT') throw new Error('an agent reads the agent view');
    const reply = view.messages.find((message) => message.id === replyId);
    expect(reply?.reply).toMatchObject({ status: 'SENT', fromAgentEmail: true });
    expect(reply?.email).toMatchObject({ senderAuthenticated: true, quoteStart: BODY.indexOf(QUOTE), signatureStart: BODY.indexOf(SIGNATURE) });
  });

  it('shows the customer the reply as support without the quoted history, signature kept', async () => {
    const { get, ticketId, replyId } = await setup();
    const view = expectOk(await get.execute({ actor: customer, ticketId }));
    const reply = view.viewer === 'CONTACT' ? view.messages.find((message) => message.id === replyId) : undefined;
    expect(reply).toMatchObject({ author: 'SUPPORT', body: `${ANSWER}\n\n${SIGNATURE}` });
    expect(JSON.stringify(reply)).not.toContain('Jane wrote');
  });
});
