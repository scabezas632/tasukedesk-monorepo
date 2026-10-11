import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { ApplyReplyDeliveredEffects } from '../apply-reply-delivered-effects.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const MESSAGE = '00000000-0000-7000-8000-0000000000d9';

describe('ApplyReplyDeliveredEffects (golden rule 4: what a delivered reply changes on its ticket)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let apply: ApplyReplyDeliveredEffects;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const deliveredAt = new Date('2026-06-01T12:05:00.000Z');
  const command = (overrides: Partial<Parameters<ApplyReplyDeliveredEffects['execute']>[0]> = {}) => ({ tenantId: TEST_TENANT_ID, ticketId, messageId: MESSAGE, deliveredAt, ...overrides });

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    apply = new ApplyReplyDeliveredEffects({ tickets, statuses, unitOfWork: new InMemoryUnitOfWork() });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: MESSAGE,
          firstMessageBody: 'Help',
        },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  });

  it('records the first response at the delivery, counts the reply and moves the last activity', async () => {
    expect(expectOk(await apply.execute(command()))).toEqual({ applied: true });
    expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ firstResponseAt: deliveredAt, lastMessageAt: deliveredAt, messageCount: 2 });
  });

  it('leaves a ticket that was CLOSED meanwhile untouched', async () => {
    statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
    const before = (await tickets.findById(ticketId)).unwrap().toSnapshot();
    expect(expectOk(await apply.execute(command()))).toEqual({ applied: false });
    expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toEqual(before);
  });

  it('answers "not found" for a ticket that does not exist', async () => {
    expectErr(await apply.execute(command({ ticketId: '00000000-0000-7000-8000-000000000999' })), TicketNotFoundError);
  });
});
