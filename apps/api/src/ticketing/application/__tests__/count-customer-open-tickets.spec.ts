import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTicketListReader } from '../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CustomerCompanyLinkNotAllowedError, TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { CountCustomerOpenTickets } from '../count-customer-open-tickets.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  platformAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const admin = agent(ADA, 'PRODUCT_ADMIN', []);
const inCategory = (statusCategory: 'NEW' | 'OPEN' | 'SOLVED' | 'CLOSED') => ({ type: 'PRODUCT', statusId: STATUS, statusCategory, workflowVersion: 1 }) as const;

describe('CountCustomerOpenTickets (ADR-0041: the number the link dialog shows before it asks)', () => {
  let tickets: InMemoryTicketRepository;
  let count: CountCustomerOpenTickets;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  let sequence = 3000;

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
        },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, version: 0 })));
    return override.id ?? opened.id;
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    count = new CountCustomerOpenTickets(tickets, new InMemoryTicketListReader(tickets), new TicketAccessPolicy());
    ticketId = await store();
  });

  it('is zero when the ticket is the only one: the dialog then asks nothing', async () => {
    expect(expectOk(await count.execute({ actor: admin, ticketId }))).toEqual({ count: 0 });
  });

  it('counts the OTHER open tickets of the customer in the product, not the one asked from, solved, closed, discarded ones, another customer', async () => {
    await store({ state: inCategory('NEW') });
    await store({ state: inCategory('OPEN') });
    await store({ state: inCategory('SOLVED') });
    await store({ state: inCategory('CLOSED') });
    await store({ contactId: JOHN });
    expect(expectOk(await count.execute({ actor: admin, ticketId }))).toEqual({ count: 2 });
  });

  it.each<[string, ActorRef]>([
    ['an AGENT of the owner team', agent(GRACE, 'AGENT', [TEAM])],
    ['a SUPERVISOR', agent(GRACE, 'SUPERVISOR', [])],
  ])('is refused to %s: the count belongs to the dialog of the one who may link', async (_, actor) => {
    expectErr(await count.execute({ actor, ticketId }), CustomerCompanyLinkNotAllowedError);
  });

  it('answers "not found" to whoever does not see the ticket and for an id that is not one', async () => {
    expectErr(await count.execute({ actor: agent(GRACE, null, [TEAM]), ticketId }), TicketNotFoundError);
    expectErr(await count.execute({ actor: admin, ticketId: 'IBU-3001' }), TicketNotFoundError);
  });
});
