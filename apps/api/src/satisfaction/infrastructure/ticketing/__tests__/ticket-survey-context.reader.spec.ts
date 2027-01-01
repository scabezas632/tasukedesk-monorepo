import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryContactRepository } from '../../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryMessageRepository } from '../../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { freezeTicket } from '../../../../../test/support/frozen-data.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Ticket } from '../../../../ticketing/domain/ticket.js';
import { TicketNumber } from '../../../../ticketing/domain/ticket-number.js';
import { RepositoryTicketSurveyContextReader } from '../ticket-survey-context.reader.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('RepositoryTicketSurveyContextReader', () => {
  const ids = new FakeIdGenerator();
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let tickets: InMemoryTicketRepository;
  let reader: RepositoryTicketSurveyContextReader;
  let ticketId: string;

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    reader = new RepositoryTicketSurveyContextReader(tickets, new InMemoryMessageRepository(), new InMemoryContactRepository());
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: ids.next(),
          statusId: ids.next(),
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: ids.next(),
          contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Help',
        },
        ctx,
      ),
    );
    expectOk(await tickets.save(ticket));
    ticketId = ticket.id;
  });

  it('has nothing to ask about a ticket whose data are frozen, so no survey leaves (ADR-0191 §5)', async () => {
    expect(await reader.contextOf(ticketId)).toMatchObject({ ticketId, productId: PRODUCT, discarded: false });
    await freezeTicket(tickets, ticketId);
    expect(await reader.contextOf(ticketId)).toBeUndefined();
  });
});
