import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { ada, ADA, ADA_CONTACT, bob, internalRequestWorld, outsider, SAM, sam, TI, TI_CLOSED, TI_OPEN, TI_SOLVED, TI_WAITING } from '../../../../test/support/internal-request-world.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { CUSTOMER_MESSAGE_ADDED } from '../../domain/message.js';
import { TICKET_STATUS_CHANGED } from '../../domain/ticket.js';
import { Ticket } from '../../domain/ticket.js';
import { InternalRequestReplyNotAllowedError, InvalidMessageDataError, TicketNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';
import { ReplyToInternalRequest } from '../reply-to-internal-request.js';
import type { ReplyToInternalRequestCommand } from '../reply-to-internal-request.js';
import { RequesterMessageWriter } from '../requester-message-writer.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const BODY = 'It is the Santiago office, second floor';

describe('ReplyToInternalRequest (ADR-0110 §5: the interlocutor writes to the other product from the origin ticket)', () => {
  let w: Awaited<ReturnType<typeof internalRequestWorld>>;
  let useCase: ReplyToInternalRequest;

  beforeEach(async () => {
    w = await internalRequestWorld();
    const unitOfWork = new InMemoryUnitOfWork();
    const writer = new RequesterMessageWriter({ tickets: w.tickets, messages: w.messages, statuses: w.statuses, workflows: w.workflows, unitOfWork, logger: new FakeAppLogger(), sla: slaKeeper() });
    useCase = new ReplyToInternalRequest({ tickets: w.tickets, dependencies: w.dependencies, statuses: w.statuses, access: new TicketAccessPolicy(), writer, unitOfWork, contexts: w.contexts });
  });

  const command = (overrides: Partial<ReplyToInternalRequestCommand> = {}): ReplyToInternalRequestCommand => ({ actor: ada, originTicketId: w.originId, dependentTicketId: w.dependentId, body: BODY, ...overrides });
  const writesNothing = (): void => {
    expect(w.tickets.outbox).toEqual([]);
    expect(w.messages.outbox).toEqual([]);
  };

  it('adds a PUBLIC requester message to the dependent ticket, signed by the agent, announced as a customer message with the agent by id', async () => {
    const { messageId } = expectOk(await useCase.execute(command({ dependentTicketId: w.dependentId.toUpperCase() })));
    const stored = (await w.messages.findById(messageId)).unwrap().toSnapshot();
    expect(stored).toMatchObject({ ticketId: w.dependentId, visibility: 'PUBLIC', author: { type: 'CONTACT', id: ADA_CONTACT }, writtenByAgentId: ADA, body: BODY });
    expect(w.messages.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([
      [CUSTOMER_MESSAGE_ADDED, { ticketId: w.dependentId, productId: TI, messageId, visibility: 'PUBLIC', writtenByAgentId: ADA }, expect.objectContaining({ type: 'AGENT', id: ADA })],
    ]);
    // Nothing reached the origin ticket: the message is TI's, never the origin's customer's (golden rule 1).
    expect((await w.messages.findByTicket(w.originId)).map((m) => m.id)).not.toContain(messageId);
  });

  it('puts a dependent ticket that waited for the requester back to work, as a customer reply does, by the system', async () => {
    await w.moveTo(w.dependentId, TI_WAITING, StatusCategory.WAITING_CUSTOMER);
    expectOk(await useCase.execute(command()));
    expect((await w.tickets.findById(w.dependentId)).unwrap().ticketState).toMatchObject({ statusId: TI_OPEN, statusCategory: 'OPEN' });
    const moved = w.tickets.outbox.filter((e) => e.type === TICKET_STATUS_CHANGED);
    expect(moved.map((e) => [e.payload['toStatusId'], e.actor.type])).toEqual([[TI_OPEN, 'SYSTEM']]);
  });

  it('reopens a SOLVED dependent ticket, as a customer reply does', async () => {
    await w.moveTo(w.dependentId, TI_SOLVED, StatusCategory.SOLVED);
    expectOk(await useCase.execute(command()));
    expect((await w.tickets.findById(w.dependentId)).unwrap().ticketState).toMatchObject({ statusId: TI_OPEN, statusCategory: 'OPEN' });
  });

  it('follows the interlocutor live: once the origin is reassigned the opener is refused and the new assignee writes', async () => {
    await w.assignOrigin(SAM);
    expectErr(await useCase.execute(command()), InternalRequestReplyNotAllowedError);
    writesNothing();
    expectOk(await useCase.execute(command({ actor: sam })));
    await w.assignOrigin(null);
    expectErr(await useCase.execute(command({ actor: sam })), InternalRequestReplyNotAllowedError); // unassigned again: the opener
    expectOk(await useCase.execute(command()));
  });

  it.each([
    ['another reader of the origin ticket', sam, 'INTERNAL_REQUEST_REPLY_NOT_ALLOWED'],
    ['an agent of the other product', bob, 'TICKET_NOT_FOUND'],
    ['an agent with no role', outsider, 'TICKET_NOT_FOUND'],
  ])('refuses %s and writes nothing', async (_, actor, code) => {
    const result = await useCase.execute(command({ actor }));
    expect(result.isErr() && result.unwrapErr().code).toBe(code);
    writesNothing();
  });

  // ADR-0121 §3: a VIEWER never writes to another product, even as the interlocutor (the opener, whose role was lowered after opening the request).
  it('refuses the opener once its role in the origin product is VIEWER, and writes nothing', async () => {
    if (ada.type !== 'AGENT') throw new Error('ada is an agent');
    const viewer = { ...ada, memberships: ada.memberships.map((m) => ({ ...m, role: 'VIEWER' as const })), teamIds: [] };
    expectErr(await useCase.execute(command({ actor: viewer })), InternalRequestReplyNotAllowedError);
    writesNothing();
  });

  it('answers "not found" for a dependent ticket that is not a dependency of that origin, and for values that are not ids', async () => {
    expectErr(await useCase.execute(command({ dependentTicketId: w.originId })), TicketNotFoundError);
    expectErr(await useCase.execute(command({ dependentTicketId: 'nope' })), TicketNotFoundError);
    expectErr(await useCase.execute(command({ originTicketId: w.dependentId })), TicketNotFoundError); // Ada does not read TI's ticket
    writesNothing();
  });

  it('refuses a CLOSED or discarded dependent ticket with TICKET_NOT_MODIFIABLE', async () => {
    await w.moveTo(w.dependentId, TI_CLOSED, StatusCategory.CLOSED);
    expect(expectErr(await useCase.execute(command()), TicketNotModifiableError).reason).toBe('CLOSED');
    writesNothing();
  });

  it.each(['origin', 'dependent'] as const)('refuses it when the %s ticket is frozen (ADR-0191 §5)', async (which) => {
    const ticket = (await w.tickets.findById(which === 'origin' ? w.originId : w.dependentId)).unwrap();
    expectOk(await w.tickets.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), frozenAt: new Date(0) })));
    w.tickets.outbox.length = 0;
    expect(expectErr(await useCase.execute(command()), TicketNotModifiableError).reason).toBe('FROZEN');
    writesNothing();
  });

  it('refuses a discarded dependent ticket', async () => {
    const ticket = (await w.tickets.findById(w.dependentId)).unwrap();
    expectOk(ticket.discard('SPAM', w.contexts.create({ actor: bob })));
    expectOk(await w.tickets.save(ticket));
    w.tickets.outbox.length = 0;
    expect(expectErr(await useCase.execute(command()), TicketNotModifiableError).reason).toBe('DISCARDED');
    writesNothing();
  });

  it.each([[''], ['   '], ['x'.repeat(20_001)]])('refuses a body that is not a message (%#)', async (body) => {
    expectErr(await useCase.execute(command({ body })), InvalidMessageDataError);
    writesNothing();
  });
});
