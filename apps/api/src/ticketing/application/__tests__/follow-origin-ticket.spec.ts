import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTicketDependencyRepository } from '../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketDependency } from '../../domain/ticket-dependency.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { FollowOriginTicket } from '../follow-origin-ticket.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TI = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const TI_TEAM = '00000000-0000-7000-8000-0000000000b2';
const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c2';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c3';
const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c5';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const RULE = '00000000-0000-7000-8000-0000000000f7';

const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'origin-ticket-lifecycle' };
const open: TicketSnapshot['state'] = { type: 'PRODUCT', statusId: OPEN_STATUS, statusCategory: 'OPEN', workflowVersion: 1 };
const solved: TicketSnapshot['state'] = { type: 'PRODUCT', statusId: SOLVED_STATUS, statusCategory: 'SOLVED', workflowVersion: 1 };
const closed: TicketSnapshot['state'] = { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 1 };
const discarded: TicketSnapshot['state'] = { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-11-01T00:00:00.000Z'), previous: { statusId: OPEN_STATUS, statusCategory: 'OPEN', workflowVersion: 1 } };

describe('FollowOriginTicket (ADR-0154 §8: the dependencies follow the end of their origin ticket)', () => {
  let tickets: InMemoryTicketRepository;
  let dependencies: InMemoryTicketDependencyRepository;
  let follow: FollowOriginTicket;
  let sequence = 10;
  const clock = new FakeClock(new Date('2026-11-13T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  /** When a stored ticket entered its status: the instant an end is remembered at (ADR-0154 §2), never the event's. */
  const since = new Date('2026-11-10T09:00:00.000Z');
  const endedBy = { type: 'AUTOMATION', id: RULE } as const;

  const store = async (productId: string, ownerTeamId: string, state: TicketSnapshot['state']): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of(productId === TI ? 'TI' : 'IBU', (sequence += 1))),
          productId,
          ownerTeamId,
          statusId: OPEN_STATUS,
          workflowVersion: 1,
          source: productId === TI ? 'INTERNAL' : 'API',
          contactId: JANE,
          contact: { displayName: 'Jane', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Please check the invoice',
        },
        contexts.create({ actor: system }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), state, statusChangedAt: since, version: 0 })));
    return opened.id;
  };
  const setState = async (ticketId: string, state: TicketSnapshot['state'], statusChangedAt = since): Promise<void> => {
    const snapshot = (await tickets.findById(ticketId)).unwrap().toSnapshot();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...snapshot, state, statusChangedAt })));
  };
  /** An internal request from `originId` to TI, its dependent ticket in `state`. */
  const requestFrom = async (originId: string, state: TicketSnapshot['state']): Promise<string> => {
    const dependentId = await store(TI, TI_TEAM, state);
    const opened = expectOk(TicketDependency.open({ originTicketId: originId, originProductId: PRODUCT, dependentTicketId: dependentId, dependentProductId: TI, openedBy: ADA }, contexts.create({ actor: system })));
    expectOk(await dependencies.save(opened));
    dependencies.outbox.length = 0;
    return dependentId;
  };
  const run = (originTicketId: string) => follow.execute({ actor: system, originTicketId, endedBy, correlationId: 'corr', causationId: 'cause' });
  const dependencyOf = (dependentId: string) => dependencies.all().find((d) => d.dependentTicketId === dependentId);

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    dependencies = new InMemoryTicketDependencyRepository();
    follow = new FollowOriginTicket(dependencies, tickets, new InMemoryUnitOfWork(), contexts);
  });

  it.each([
    ['SOLVED', solved],
    ['CLOSED', closed],
    ['DISCARDED', discarded],
  ] as const)('tells the open request that its origin ticket ended %s, since the origin entered that state, by ids and who ended it', async (state, origin) => {
    const originId = await store(PRODUCT, TEAM, origin);
    const dependentId = await requestFrom(originId, open);
    expect(expectOk(await run(originId))).toEqual({ changed: 1 });
    expect(dependencyOf(dependentId)?.originEnded).toEqual({ state, at: origin.type === 'DISCARDED' ? origin.discardedAt : since });
    const [event] = dependencies.outbox;
    expect(event?.type).toBe('ticketing.origin-ticket-ended');
    expect(event?.payload).toEqual({ originTicketId: originId, originProductId: PRODUCT, dependentTicketId: dependentId, dependentProductId: TI, state, first: true, endedBy });
    expect([event?.correlationId, event?.causationId]).toEqual(['corr', 'cause']);
  });

  it('skips the requests whose dependent ticket is already resolved, and tells the open ones', async () => {
    const originId = await store(PRODUCT, TEAM, solved);
    const isOpen = await requestFrom(originId, open);
    const isSolved = await requestFrom(originId, solved);
    const isClosed = await requestFrom(originId, closed);
    const isDiscarded = await requestFrom(originId, discarded);
    expect(expectOk(await run(originId))).toEqual({ changed: 1 });
    expect([isOpen, isSolved, isClosed, isDiscarded].map((d) => dependencyOf(d)?.originEnded?.state ?? null)).toEqual(['SOLVED', null, null, null]);
  });

  it('records a SOLVED then CLOSED origin once as the first end and once more as a later one, and a repeated event as nothing', async () => {
    const originId = await store(PRODUCT, TEAM, solved);
    await requestFrom(originId, open);
    expectOk(await run(originId));
    expect(expectOk(await run(originId))).toEqual({ changed: 0 });
    await setState(originId, closed);
    expect(expectOk(await run(originId))).toEqual({ changed: 1 });
    expect(expectOk(await run(originId))).toEqual({ changed: 0 });
    expect(dependencies.outbox.map((e) => (e.payload as { state: string; first: boolean }).first)).toEqual([true, false]);
  });

  it('stamps the end with when the origin entered its state now, so a late event of a ticket closed since records the close instant', async () => {
    const closedAt = new Date('2026-11-12T16:30:00.000Z');
    const originId = await store(PRODUCT, TEAM, solved);
    const dependentId = await requestFrom(originId, open);
    await setState(originId, closed, closedAt);
    expect(expectOk(await run(originId))).toEqual({ changed: 1 });
    expect(dependencyOf(dependentId)?.originEnded).toEqual({ state: 'CLOSED', at: closedAt });
    expect(expectOk(await run(originId))).toEqual({ changed: 0 });
  });

  it('reads the origin ticket now, not the event: a late event of a ticket reopened since ends nothing', async () => {
    const originId = await store(PRODUCT, TEAM, open);
    await requestFrom(originId, open);
    expect(expectOk(await run(originId))).toEqual({ changed: 0 });
    expect(dependencies.outbox).toEqual([]);
  });

  it('forgets the end of every dependency that remembers one when the origin ticket is open again, whether its request is open or not', async () => {
    const originId = await store(PRODUCT, TEAM, solved);
    const first = await requestFrom(originId, open);
    const second = await requestFrom(originId, open);
    expectOk(await run(originId));
    await setState((await tickets.findById(second)).unwrap().id, solved); // that request was resolved since
    await setState(originId, open);
    dependencies.outbox.length = 0;
    expect(expectOk(await run(originId))).toEqual({ changed: 2 });
    expect([first, second].map((d) => dependencyOf(d)?.originEnded)).toEqual([null, null]);
    expect(dependencies.outbox.map((e) => e.type)).toEqual(['ticketing.origin-ticket-reopened', 'ticketing.origin-ticket-reopened']);
    expect(expectOk(await run(originId))).toEqual({ changed: 0 });
  });

  it('does nothing for a missing origin ticket, one with no dependencies, or an id that is not one', async () => {
    expect(expectOk(await run('00000000-0000-7000-8000-0000000000d0'))).toEqual({ changed: 0 });
    expect(expectOk(await run(await store(PRODUCT, TEAM, solved)))).toEqual({ changed: 0 });
    expect(expectOk(await run('IBU-1'))).toEqual({ changed: 0 });
    expect(dependencies.outbox).toEqual([]);
  });

  it('answers the ConcurrencyError of a stale write, so the event is retried', async () => {
    const originId = await store(PRODUCT, TEAM, solved);
    await requestFrom(originId, open);
    vi.spyOn(dependencies, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('TicketDependency', 'x')));
    expectErr(await run(originId), ConcurrencyError);
  });

  it('canonicalizes the ticket id it is given', async () => {
    const originId = await store(PRODUCT, TEAM, solved);
    await requestFrom(originId, open);
    expect(expectOk(await run(originId.toUpperCase()))).toEqual({ changed: 1 });
  });
});
