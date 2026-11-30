import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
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
import { EscalationWindow } from '../escalation-window.js';
import { TrackTicketDependency } from '../track-ticket-dependency.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TI = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const TI_TEAM = '00000000-0000-7000-8000-0000000000b2';
const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c2';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c3';
const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c5';
const REVIEW_STATUS = '00000000-0000-7000-8000-0000000000c6';
const PENDING_STATUS = '00000000-0000-7000-8000-0000000000c7';
const ASKED_STATUS = '00000000-0000-7000-8000-0000000000c8';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const JANE = '00000000-0000-7000-8000-0000000000c9';

const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'internal-request-lifecycle' };
const open: TicketSnapshot['state'] = { type: 'PRODUCT', statusId: OPEN_STATUS, statusCategory: 'OPEN', workflowVersion: 1 };
const solved: TicketSnapshot['state'] = { type: 'PRODUCT', statusId: SOLVED_STATUS, statusCategory: 'SOLVED', workflowVersion: 1 };
const closed: TicketSnapshot['state'] = { type: 'PRODUCT', statusId: CLOSED_STATUS, statusCategory: 'CLOSED', workflowVersion: 1 };
const discarded: TicketSnapshot['state'] = { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-11-01T00:00:00.000Z'), previous: { statusId: OPEN_STATUS, statusCategory: 'OPEN', workflowVersion: 1 } };

describe('TrackTicketDependency (ADR-0110 §3: the dependent ticket\'s lifecycle resolves and reopens its dependency)', () => {
  let tickets: InMemoryTicketRepository;
  let dependencies: InMemoryTicketDependencyRepository;
  let track: TrackTicketDependency;
  let sequence = 10;
  const clock = new FakeClock(new Date('2026-11-13T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const at = new Date('2026-11-13T11:59:00.000Z');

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
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), state, version: 0 })));
    return opened.id;
  };

  /** An origin ticket and its internal request to TI, the dependent ticket in `state`. */
  const requestIn = async (state: TicketSnapshot['state']): Promise<{ originId: string; dependentId: string }> => {
    const originId = await store(PRODUCT, TEAM, open);
    const dependentId = await store(TI, TI_TEAM, state);
    const opened = expectOk(TicketDependency.open({ originTicketId: originId, originProductId: PRODUCT, dependentTicketId: dependentId, dependentProductId: TI, openedBy: ADA }, contexts.create({ actor: system })));
    expectOk(await dependencies.save(opened));
    dependencies.outbox.length = 0;
    return { originId, dependentId };
  };
  const run = (dependentTicketId: string) => track.execute({ actor: system, dependentTicketId, occurredAt: at, correlationId: 'corr', causationId: 'cause' });
  const dependencyOf = (dependentId: string) => dependencies.all().find((d) => d.dependentTicketId === dependentId);

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    dependencies = new InMemoryTicketDependencyRepository();
    const unitOfWork = new InMemoryUnitOfWork();
    const statuses = new FakeStatusDirectory();
    statuses.setReopen(PRODUCT, OPEN_STATUS);
    statuses.setEscalationSync(PRODUCT, REVIEW_STATUS, PENDING_STATUS);
    statuses.setInformationRequested(PRODUCT, ASKED_STATUS);
    const escalations = new FakeOpenEscalationsReader();
    const window = new EscalationWindow({ statuses, workflows: new FakeWorkflowDirectory(), dependencies, tickets, escalations, unitOfWork, logger: new FakeAppLogger(), sla: slaKeeper() });
    track = new TrackTicketDependency(dependencies, tickets, unitOfWork, contexts, escalations, window);
  });

  it.each([
    ['SOLVED', solved],
    ['CLOSED', closed],
    ['DISCARDED', discarded],
  ])('resolves the dependency when its dependent ticket is %s, at the time of the event, and records it by ids only', async (_, state) => {
    const { originId, dependentId } = await requestIn(state);
    expect(expectOk(await run(dependentId))).toEqual({ changed: true });
    expect(dependencyOf(dependentId)?.resolvedAt).toEqual(at);
    const [event] = dependencies.outbox;
    expect(event?.type).toBe('ticketing.ticket-dependency-resolved');
    expect(event?.payload).toEqual({ originTicketId: originId, originProductId: PRODUCT, dependentTicketId: dependentId, dependentProductId: TI });
    expect(event?.correlationId).toBe('corr');
    expect(event?.causationId).toBe('cause');
  });

  it('reopens a resolved dependency when its dependent ticket is open again', async () => {
    const { dependentId } = await requestIn(solved);
    expectOk(await run(dependentId));
    const reopened = (await tickets.findById(dependentId)).unwrap().toSnapshot();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...reopened, state: open })));
    dependencies.outbox.length = 0;
    expect(expectOk(await run(dependentId))).toEqual({ changed: true });
    expect(dependencyOf(dependentId)?.resolvedAt).toBeNull();
    expect(dependencies.outbox.map((e) => e.type)).toEqual(['ticketing.ticket-dependency-reopened']);
  });

  it('is idempotent: a redelivered event, or one whose state the dependency already has, changes and records nothing', async () => {
    const { dependentId } = await requestIn(solved);
    expectOk(await run(dependentId));
    dependencies.outbox.length = 0;
    expect(expectOk(await run(dependentId))).toEqual({ changed: false });
    expect(dependencies.outbox).toEqual([]);
    const { dependentId: stillOpen } = await requestIn(open);
    expect(expectOk(await run(stillOpen))).toEqual({ changed: false });
    expect(dependencies.outbox).toEqual([]);
  });

  it('reads the dependent ticket now, not the event: a late event of a ticket reopened since does not resolve it', async () => {
    const { dependentId } = await requestIn(open);
    expect(expectOk(await run(dependentId))).toEqual({ changed: false });
    expect(dependencyOf(dependentId)?.resolvedAt).toBeNull();
  });

  it('does nothing for a ticket that no internal request opened', async () => {
    const lone = await store(TI, TI_TEAM, solved);
    expect(expectOk(await run(lone))).toEqual({ changed: false });
    expect(dependencies.outbox).toEqual([]);
  });

  it('answers the ConcurrencyError of a stale write, so the event is retried', async () => {
    const { dependentId } = await requestIn(solved);
    vi.spyOn(dependencies, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('TicketDependency', 'x')));
    expectErr(await run(dependentId), ConcurrencyError);
  });

  it('canonicalizes the ticket id it is given', async () => {
    const { dependentId } = await requestIn(closed);
    expect(expectOk(await run(dependentId.toUpperCase()))).toEqual({ changed: true });
  });
});
