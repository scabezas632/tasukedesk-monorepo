import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { RecomputeSlaDueInstants } from '../recompute-sla-due-instants.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const WAITING = '00000000-0000-7000-8000-0000000000c3';
const at = (iso: string): Date => new Date(iso);

/**
 * ADR-0059 §3: after a change of the product's calendar, a background process moves the due instant of every clock that runs since before the change: the
 * time still to run takes the new calendar, the time counted never changes. Idempotent and per product.
 */
describe('RecomputeSlaDueInstants (ADR-0059 §3)', () => {
  const clock = new FakeClock(at('2026-10-15T09:00:00Z')); // Thursday
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let tickets: InMemoryTicketRepository;
  let terms: FakeSlaTermsDirectory;
  let recompute: RecomputeSlaDueInstants;
  let sequence = 0;

  const aTicketWithClocks = async (productId = PRODUCT): Promise<string> => {
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId,
          ownerTeamId: '00000000-0000-7000-8000-0000000000b1',
          statusId: '00000000-0000-7000-8000-0000000000c1',
          workflowVersion: 1,
          source: 'WEB',
          contactId: '00000000-0000-7000-8000-0000000000cc',
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Help',
        },
        system(),
      ),
    );
    expectOk(await tickets.save(ticket));
    await startClocksOf(tickets, ticket.id, system()); // every minute counts (slaOn): NORMAL resolution due Friday 12:00
    return ticket.id;
  };
  const clocksOf = async (ticketId: string) => (await tickets.findById(ticketId)).unwrap().slaClocks;
  const office = BusinessCalendar.defaultIn('UTC').unwrap();
  const changeAt = (iso: string) => terms.configure(PRODUCT, slaOn({ calendar: office, calendarHistory: [{ calendar: slaOn().calendar, until: at(iso) }] }));

  beforeEach(() => {
    clock.advance({ milliseconds: at('2026-10-15T09:00:00Z').getTime() - clock.now().getTime() });
    tickets = new InMemoryTicketRepository();
    terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn());
    recompute = new RecomputeSlaDueInstants({ tickets, terms, unitOfWork: new InMemoryUnitOfWork(), contexts, pageSize: 2 });
  });

  it('moves the due instant of every running clock of the product with the new calendar from now, page after page, keeping the time counted', async () => {
    const running = [await aTicketWithClocks(), await aTicketWithClocks(), await aTicketWithClocks()];
    clock.advance({ minutes: 180 }); // 12:00
    changeAt('2026-10-15T12:00:00Z');
    clock.advance({ minutes: 60 }); // 13:00: the task runs a little after the change
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 3 });
    for (const ticketId of running) {
      // 180 minutes on the old calendar (09-12), 60 on the new one (12-13); 1380 left of 1620: 13-18 today, 9 h on Friday, 9 h on Monday.
      expect((await clocksOf(ticketId))?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 240, since: at('2026-10-15T13:00:00Z'), dueAt: at('2026-10-19T18:00:00Z') });
    }
  });

  it('is idempotent: running it again writes nothing', async () => {
    const ticketId = await aTicketWithClocks();
    clock.advance({ minutes: 180 });
    changeAt('2026-10-15T12:00:00Z');
    await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
    const version = (await tickets.findById(ticketId)).unwrap().version;
    clock.advance({ minutes: 30 });
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 0 });
    expect((await tickets.findById(ticketId)).unwrap().version).toBe(version);
  });

  it('leaves paused clocks, clocks of other products and products whose calendar never changed alone', async () => {
    const paused = await aTicketWithClocks();
    const ticket = (await tickets.findById(paused)).unwrap();
    expectOk(ticket.transitionTo({ statusId: WAITING, statusCategory: StatusCategory.WAITING_CUSTOMER }, system()));
    ticket.keepSlaClocks(slaOn(), system());
    expectOk(await tickets.save(ticket));
    const other = await aTicketWithClocks('00000000-0000-7000-8000-0000000000bb');
    const before = [await clocksOf(paused), await clocksOf(other)];
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 0 }); // no change yet
    clock.advance({ minutes: 60 });
    changeAt('2026-10-15T09:30:00Z');
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 0 });
    expect([await clocksOf(paused), await clocksOf(other)]).toEqual(before);
  });
});
