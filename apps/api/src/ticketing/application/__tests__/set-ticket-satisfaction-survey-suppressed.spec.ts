import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { SatisfactionSurveySuppressNotAllowedError, TicketNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';
import { SetTicketSatisfactionSurveySuppressed } from '../set-ticket-satisfaction-survey-suppressed.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const grace = agent(GRACE, 'SUPERVISOR', []);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

describe('SetTicketSatisfactionSurveySuppressed (ADR-0086 §4)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let setSuppressed: SetTicketSatisfactionSurveySuppressed;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  let sequence = 1041;

  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
          subject: 'Original',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, version: 0 })));
    tickets.outbox.length = 0;
    return opened.id;
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    setSuppressed = new SetTicketSatisfactionSurveySuppressed(tickets, statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), ids));
    ticketId = await store();
  });

  it('lets the owner team set and clear the flag, recording the event', async () => {
    expectOk(await setSuppressed.execute({ actor: ada, ticketId, suppressed: true }));
    expect((await tickets.findById(ticketId)).unwrap().toSnapshot().satisfactionSurveySuppressed).toBe(true);
    expect(tickets.outbox[0]?.type).toBe('ticketing.ticket-satisfaction-survey-suppressed');
    tickets.outbox.length = 0;
    expectOk(await setSuppressed.execute({ actor: ada, ticketId, suppressed: true }));
    expect(tickets.outbox).toEqual([]);
    expectOk(await setSuppressed.execute({ actor: ada, ticketId, suppressed: false }));
    expect((await tickets.findById(ticketId)).unwrap().toSnapshot().satisfactionSurveySuppressed).toBe(false);
  });

  it('refuses a supervisor outside the team and hides the ticket from strangers', async () => {
    expectErr(await setSuppressed.execute({ actor: grace, ticketId, suppressed: true }), SatisfactionSurveySuppressNotAllowedError);
    expectErr(await setSuppressed.execute({ actor: agent('ghost', 'AGENT', []), ticketId, suppressed: true }), TicketNotFoundError);
  });

  it('refuses the customer and a CLOSED or DISCARDED ticket', async () => {
    expectErr(await setSuppressed.execute({ actor: customer, ticketId, suppressed: true }), SatisfactionSurveySuppressNotAllowedError);
    try {
      statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
      expect(expectErr(await setSuppressed.execute({ actor: ada, ticketId, suppressed: true }), TicketNotModifiableError).reason).toBe('CLOSED');
    } finally {
      statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    }
    const discarded = await store({
      state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T12:00:00.000Z'), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } },
    });
    expect(expectErr(await setSuppressed.execute({ actor: ada, ticketId: discarded, suppressed: true }), TicketNotModifiableError).reason).toBe('DISCARDED');
  });
});
