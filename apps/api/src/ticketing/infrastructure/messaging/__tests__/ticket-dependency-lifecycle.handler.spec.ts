import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketDependencyRepository } from '../../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import { EscalationWindow } from '../../../application/escalation-window.js';
import { TrackTicketDependency } from '../../../application/track-ticket-dependency.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketDependency } from '../../../domain/ticket-dependency.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { TicketDependencyLifecycleHandler } from '../ticket-dependency-lifecycle.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TI = '00000000-0000-7000-8000-0000000000bb';
const TICKET = '00000000-0000-7000-8000-0000000000d1';
const ORIGIN = '00000000-0000-7000-8000-0000000000d9';
const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c2';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c3';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const EVENT = '00000000-0000-7000-8000-0000000000f1';
const AT = new Date('2026-11-13T10:00:00.000Z');

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: EVENT,
  type,
  schemaVersion: 1,
  occurredAt: AT,
  aggregateType: 'Ticket',
  aggregateId: TICKET,
  aggregateVersion: 3,
  tenantId: TEST_TENANT_ID,
  productId: TI,
  actor: { type: 'AGENT', id: ADA },
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});
const moved = (from: string, to: string) => ({ ticketId: TICKET, productId: TI, fromStatusId: OPEN_STATUS, toStatusId: SOLVED_STATUS, from, to, workflowVersion: 1 });

describe('TicketDependencyLifecycleHandler (ADR-0110 §3: a dependency follows its dependent ticket)', () => {
  let execute: ReturnType<typeof vi.fn>;
  let handler: TicketDependencyLifecycleHandler;

  beforeEach(() => {
    execute = vi.fn().mockResolvedValue(Ok({ changed: true }));
    handler = new TicketDependencyLifecycleHandler({ execute } as unknown as TrackTicketDependency);
  });

  it('has a stable inbox name and listens to the moves, reopenings, discards and restores of a ticket, and to the opening of an internal request', () => {
    expect(handler.consumer).toBe('ticketing-dependency-lifecycle');
    expect(handler.eventTypes).toEqual(['ticketing.ticket-status-changed', 'ticketing.ticket-reopened', 'ticketing.ticket-discarded', 'ticketing.ticket-restored', 'ticketing.internal-request-opened']);
  });

  it('tracks the dependent ticket of an internal request that opened (ADR-0125 §2: its dependency opens the window of the origin ticket)', async () => {
    await handler.handle(envelope('ticketing.internal-request-opened', { originTicketId: ORIGIN, originProductId: PRODUCT, dependentTicketId: TICKET, dependentProductId: TI }));
    expect(execute).toHaveBeenCalledWith({
      actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'ticket-dependency-lifecycle' },
      dependentTicketId: TICKET,
      occurredAt: AT,
      correlationId: 'corr',
      causationId: EVENT,
    });
  });

  it.each<[string, Record<string, unknown>]>([
    ['ticketing.ticket-status-changed', moved('OPEN', 'SOLVED')],
    ['ticketing.ticket-status-changed', moved('OPEN', 'CLOSED')],
    ['ticketing.ticket-status-changed', moved('SOLVED', 'OPEN')],
    ['ticketing.ticket-status-changed', moved('OPEN', 'WAITING_CUSTOMER')],
    ['ticketing.ticket-status-changed', moved('WAITING_CUSTOMER', 'OPEN')],
    ['ticketing.ticket-reopened', { ...moved('SOLVED', 'OPEN'), messageId: EVENT, resolutionCycle: 1 }],
    ['ticketing.ticket-discarded', { ticketId: TICKET, productId: TI, reason: 'SPAM', previousStatusId: OPEN_STATUS }],
    ['ticketing.ticket-restored', { ticketId: TICKET, productId: TI, statusId: OPEN_STATUS, workflowVersion: 1 }],
  ])('tracks the ticket of %s as the system, at the event\'s instant, caused by the event', async (type, payload) => {
    await handler.handle(envelope(type, payload));
    expect(execute).toHaveBeenCalledWith({
      actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'ticket-dependency-lifecycle' },
      dependentTicketId: TICKET,
      occurredAt: AT,
      correlationId: 'corr',
      causationId: EVENT,
    });
  });

  it('ignores a move that neither enters nor leaves SOLVED, CLOSED or WAITING_CUSTOMER: it changes neither a dependency nor the turn (ADR-0125 §3)', async () => {
    await handler.handle(envelope('ticketing.ticket-status-changed', moved('NEW', 'OPEN')));
    await handler.handle(envelope('ticketing.ticket-status-changed', moved('OPEN', 'ON_HOLD')));
    expect(execute).not.toHaveBeenCalled();
  });

  it('fails for good, without echoing it, on a payload that breaks its contract', async () => {
    await expect(handler.handle(envelope('ticketing.ticket-discarded', { ticketId: 'jane@acme.example.com' }))).rejects.toThrow(PermanentHandlerError);
    await expect(handler.handle(envelope('ticketing.ticket-discarded', { ticketId: 'jane@acme.example.com' }))).rejects.not.toThrow(/jane/);
  });

  it('throws a stale write so that the dispatcher retries the event', async () => {
    execute.mockResolvedValueOnce(Err(new ConcurrencyError('TicketDependency', TICKET)));
    await expect(handler.handle(envelope('ticketing.ticket-status-changed', moved('OPEN', 'SOLVED')))).rejects.toThrow(ConcurrencyError);
  });

  it('resolves a dependency once under redelivery, with the real use case', async () => {
    const tickets = new InMemoryTicketRepository();
    const dependencies = new InMemoryTicketDependencyRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(AT), new FakeIdGenerator());
    const system = { type: 'SYSTEM' as const, tenantId: TEST_TENANT_ID, reason: 'test' };
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('TI', 8)),
          productId: TI,
          ownerTeamId: ORIGIN,
          statusId: SOLVED_STATUS,
          workflowVersion: 1,
          source: 'INTERNAL',
          contactId: ADA,
          contact: { displayName: 'Ada', email: 'ada@example.com', companyId: null },
          firstMessageId: EVENT,
          firstMessageBody: 'Please check',
        },
        contexts.create({ actor: system }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), state: { type: 'PRODUCT', statusId: SOLVED_STATUS, statusCategory: 'SOLVED', workflowVersion: 1 }, version: 0 })));
    expectOk(await dependencies.save(expectOk(TicketDependency.open({ originTicketId: ORIGIN, originProductId: PRODUCT, dependentTicketId: opened.id, dependentProductId: TI, openedBy: ADA }, contexts.create({ actor: system })))));
    dependencies.outbox.length = 0;
    const uow = new InMemoryUnitOfWork();
    const escalations = new FakeOpenEscalationsReader();
    const window = new EscalationWindow({ statuses: new FakeStatusDirectory(), workflows: new FakeWorkflowDirectory(), dependencies, tickets, escalations, unitOfWork: uow, logger: new FakeAppLogger(), sla: slaKeeper() });
    const real = new TicketDependencyLifecycleHandler(new TrackTicketDependency(dependencies, tickets, uow, contexts, escalations, window));
    const event = envelope('ticketing.ticket-status-changed', { ...moved('OPEN', 'SOLVED'), ticketId: opened.id });
    await real.handle(event);
    await real.handle(event);
    expect(dependencies.outbox.map((e) => e.type)).toEqual(['ticketing.ticket-dependency-resolved']);
    expect(dependencies.all()[0]?.resolvedAt).toEqual(AT);
  });
});
