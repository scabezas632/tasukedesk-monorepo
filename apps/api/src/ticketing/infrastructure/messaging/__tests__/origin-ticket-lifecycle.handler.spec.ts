import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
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
import { FollowOriginTicket } from '../../../application/follow-origin-ticket.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketDependency } from '../../../domain/ticket-dependency.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { OriginTicketLifecycleHandler } from '../origin-ticket-lifecycle.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TI = '00000000-0000-7000-8000-0000000000bb';
const TICKET = '00000000-0000-7000-8000-0000000000d1';
const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c2';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c3';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const RULE = '00000000-0000-7000-8000-0000000000f7';
const EVENT = '00000000-0000-7000-8000-0000000000f1';
const AT = new Date('2026-11-13T10:00:00.000Z');

const envelope = (type: string, payload: Record<string, unknown>, actor: EventEnvelope['actor'] = { type: 'AGENT', id: ADA }): EventEnvelope => ({
  id: EVENT,
  type,
  schemaVersion: 1,
  occurredAt: AT,
  aggregateType: 'Ticket',
  aggregateId: TICKET,
  aggregateVersion: 3,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor,
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});
const moved = (from: string, to: string) => ({ ticketId: TICKET, productId: PRODUCT, fromStatusId: OPEN_STATUS, toStatusId: SOLVED_STATUS, from, to, workflowVersion: 1 });

describe('OriginTicketLifecycleHandler (ADR-0154 §8: a dependency follows its origin ticket)', () => {
  let execute: ReturnType<typeof vi.fn>;
  let handler: OriginTicketLifecycleHandler;

  beforeEach(() => {
    execute = vi.fn().mockResolvedValue(Ok({ changed: 1 }));
    handler = new OriginTicketLifecycleHandler({ execute } as unknown as FollowOriginTicket);
  });

  it('has a stable inbox name and listens to the moves, discards, reopenings and restores of a ticket', () => {
    expect(handler.consumer).toBe('ticketing-origin-ticket-lifecycle');
    expect(handler.eventTypes).toEqual(['ticketing.ticket-status-changed', 'ticketing.ticket-discarded', 'ticketing.ticket-reopened', 'ticketing.ticket-restored']);
  });

  it.each<[string, Record<string, unknown>]>([
    ['ticketing.ticket-status-changed', moved('OPEN', 'SOLVED')],
    ['ticketing.ticket-status-changed', moved('SOLVED', 'CLOSED')],
    ['ticketing.ticket-status-changed', moved('SOLVED', 'OPEN')],
    ['ticketing.ticket-reopened', { ...moved('SOLVED', 'OPEN'), messageId: EVENT, resolutionCycle: 1 }],
    ['ticketing.ticket-discarded', { ticketId: TICKET, productId: PRODUCT, reason: 'SPAM', previousStatusId: OPEN_STATUS }],
    ['ticketing.ticket-restored', { ticketId: TICKET, productId: PRODUCT, statusId: OPEN_STATUS, workflowVersion: 1 }],
  ])('follows the ticket of %s as the system, at the event instant, with the actor that changed it', async (type, payload) => {
    await handler.handle(envelope(type, payload));
    expect(execute).toHaveBeenCalledWith({
      actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'origin-ticket-lifecycle' },
      originTicketId: TICKET,
      occurredAt: AT,
      endedBy: { type: 'AGENT', id: ADA },
      correlationId: 'corr',
      causationId: EVENT,
    });
  });

  it('still follows a ticket that an automation changed (ADR-0154 §3), naming the rule as who ended it', async () => {
    await handler.handle(envelope('ticketing.ticket-status-changed', moved('OPEN', 'SOLVED'), { type: 'AUTOMATION', id: RULE }));
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ originTicketId: TICKET, endedBy: { type: 'AUTOMATION', id: RULE } }));
  });

  it('ignores a move between open categories and an event of another type', async () => {
    await handler.handle(envelope('ticketing.ticket-status-changed', moved('NEW', 'OPEN')));
    await handler.handle(envelope('ticketing.ticket-status-changed', moved('OPEN', 'WAITING_CUSTOMER')));
    await handler.handle(envelope('ticketing.ticket-assigned', { ticketId: TICKET }));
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

  it('records the end of the origin once under redelivery, with the real use case', async () => {
    const tickets = new InMemoryTicketRepository();
    const dependencies = new InMemoryTicketDependencyRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(AT), new FakeIdGenerator());
    const system = { type: 'SYSTEM' as const, tenantId: TEST_TENANT_ID, reason: 'test' };
    const make = async (productId: string, number: number) => {
      const opened = expectOk(
        Ticket.open(
          {
            number: expectOk(TicketNumber.of(productId === TI ? 'TI' : 'IBU', number)),
            productId,
            ownerTeamId: TICKET,
            statusId: SOLVED_STATUS,
            workflowVersion: 1,
            source: 'API',
            contactId: ADA,
            contact: { displayName: 'Ada', email: 'ada@example.com', companyId: null },
            firstMessageId: EVENT,
            firstMessageBody: 'Please check',
          },
          contexts.create({ actor: system }),
        ),
      );
      const state = productId === TI ? { type: 'PRODUCT' as const, statusId: OPEN_STATUS, statusCategory: 'OPEN' as const, workflowVersion: 1 } : { type: 'PRODUCT' as const, statusId: SOLVED_STATUS, statusCategory: 'SOLVED' as const, workflowVersion: 1 };
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), state, version: 0 })));
      return opened.id;
    };
    const origin = await make(PRODUCT, 7);
    const dependent = await make(TI, 8);
    expectOk(await dependencies.save(expectOk(TicketDependency.open({ originTicketId: origin, originProductId: PRODUCT, dependentTicketId: dependent, dependentProductId: TI, openedBy: ADA }, contexts.create({ actor: system })))));
    dependencies.outbox.length = 0;
    const real = new OriginTicketLifecycleHandler(new FollowOriginTicket(dependencies, tickets, new InMemoryUnitOfWork(), contexts));
    const event = envelope('ticketing.ticket-status-changed', { ...moved('OPEN', 'SOLVED'), ticketId: origin });
    await real.handle(event);
    await real.handle(event);
    expect(dependencies.outbox.map((e) => e.type)).toEqual(['ticketing.origin-ticket-ended']);
    expect(dependencies.all().find((d) => d.dependentTicketId === dependent)?.originEnded).toEqual({ state: 'SOLVED', at: AT });
  });
});
