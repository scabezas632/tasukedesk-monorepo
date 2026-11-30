import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketDependencyRepository } from '../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { MoveTicketToCategory } from '../move-ticket-to-category.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TransitionTicket } from '../transition-ticket.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const IN_PROGRESS = '00000000-0000-7000-8000-0000000000c2';
const JANE = '00000000-0000-7000-8000-0000000000c9';

/**
 * ADR-0125 §2: the actor of an integration moves a ticket to one STATUS through `TransitionTicket` only. The status by category (ADR-0084 §3), shared by the
 * bulk action and the automations, never admits it, even where `TransitionTicket` would take the same edge for it.
 */
describe('MoveTicketToCategory with an INTEGRATION actor (ADR-0125 §2)', () => {
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const integration: ActorRef = { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId: PRODUCT, connectionId: '00000000-0000-7000-8000-00000000c0c1' };
  const rule: ActorRef = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: '00000000-0000-7000-8000-0000000000f1' };
  let tickets: InMemoryTicketRepository;
  let transition: TransitionTicket;
  let move: MoveTicketToCategory;
  let ticketId: string;

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW_STATUS, StatusCategory.NEW);
    statuses.set(PRODUCT, IN_PROGRESS, StatusCategory.OPEN);
    const workflows = new FakeWorkflowDirectory();
    workflows.add({ productId: PRODUCT, version: 3, from: NEW_STATUS, to: IN_PROGRESS, toCategory: StatusCategory.OPEN, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } });
    const access = new TicketAccessPolicy();
    transition = new TransitionTicket(tickets, workflows, new FakeOpenEscalationsReader(), access, new InMemoryUnitOfWork(), contexts, slaKeeper(), new InMemoryTicketDependencyRepository());
    move = new MoveTicketToCategory({ tickets, statuses, workflows, access, transition });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: NEW_STATUS,
          workflowVersion: 3,
          source: 'API',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    tickets.outbox.length = 0;
  });

  it('refuses it as "not found" and writes nothing, while a rule of the same product moves the ticket through the same edge', async () => {
    expect(await move.execute({ actor: integration, ticketId, category: StatusCategory.OPEN })).toEqual({ ticketId, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_FOUND' } });
    expect(tickets.outbox).toEqual([]);

    expect(await move.execute({ actor: rule, ticketId, category: StatusCategory.OPEN })).toEqual({ ticketId, outcome: 'CHANGED' });
  });

  it('leaves TransitionTicket as the one way the integration moves the ticket', async () => {
    expect(expectOk(await transition.execute({ actor: integration, ticketId, toStatusId: IN_PROGRESS }))).toEqual({ statusId: IN_PROGRESS, statusCategory: 'OPEN' });
  });
});
