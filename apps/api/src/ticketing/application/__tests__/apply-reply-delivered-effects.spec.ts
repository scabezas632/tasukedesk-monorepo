import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeSlaTermsDirectory, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { ApplyReplyDeliveredEffects } from '../apply-reply-delivered-effects.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const WAITING = '00000000-0000-7000-8000-0000000000c4';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const FIRST = '00000000-0000-7000-8000-0000000000d8';
const ADA = '00000000-0000-7000-8000-0000000000e1';

describe('ApplyReplyDeliveredEffects (golden rule 4: what a delivered reply changes on its ticket)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let replyId: string;
  let statuses: FakeStatusDirectory;
  let workflows: FakeWorkflowDirectory;
  let apply: ApplyReplyDeliveredEffects;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const deliveredAt = new Date('2026-06-01T12:05:00.000Z');
  const command = (overrides: Partial<Parameters<ApplyReplyDeliveredEffects['execute']>[0]> = {}) => ({ tenantId: TEST_TENANT_ID, ticketId, messageId: replyId, deliveredAt, ...overrides });

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    statuses.setWaitingCustomer(PRODUCT, WAITING);
    workflows = new FakeWorkflowDirectory();
    workflows.reference(PRODUCT, 1, WAITING);
    messages = new InMemoryMessageRepository();
    apply = new ApplyReplyDeliveredEffects({ tickets, messages, statuses, workflows, unitOfWork: new InMemoryUnitOfWork(), contexts, sla: slaKeeper(), escalations: new FakeOpenEscalationsReader() });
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
          firstMessageId: FIRST,
          firstMessageBody: 'Help',
        },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    tickets.outbox.length = 0;
    replyId = await deliveredReply();
  });

  /** A reply of the ticket that reached the customer (SENT), saved: the one whose ReplyDelivered the effects follow. */
  const deliveredReply = async (awaitCustomerReply = false): Promise<string> => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Done', signature: null, senderName: 'Ada · Acme', sendAt: clock.now(), awaitCustomerReply }, ctx));
    expectOk(reply.startSending());
    expectOk(reply.markDelivered(ctx));
    expectOk(await messages.save(reply));
    return reply.id;
  };

  // A redelivered event, or a handler that runs again after a commit it could not acknowledge, applies the effects of the same reply once.
  it('applies the effects of a reply once, however many times its ReplyDelivered arrives', async () => {
    expect(expectOk(await apply.execute(command()))).toEqual({ applied: true });
    expect(expectOk(await apply.execute(command({ deliveredAt: new Date('2026-06-01T12:09:00.000Z') })))).toEqual({ applied: false });

    expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ firstResponseAt: deliveredAt, lastMessageAt: deliveredAt, messageCount: 2 });
  });

  it('applies the effects of each reply once: a second reply counts, a repeat of the first does not', async () => {
    const second = await deliveredReply();
    const later = new Date('2026-06-01T12:07:00.000Z');
    expectOk(await apply.execute(command()));
    expectOk(await apply.execute(command({ messageId: second, deliveredAt: later })));
    expectOk(await apply.execute(command()));

    expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ firstResponseAt: deliveredAt, lastMessageAt: later, messageCount: 3 });
  });

  it('applies nothing for a message that is not a delivered reply of the ticket', async () => {
    expect(expectOk(await apply.execute(command({ messageId: '00000000-0000-7000-8000-000000000999' })))).toEqual({ applied: false });
    expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ messageCount: 1, firstResponseAt: null });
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

  /** The stored ticket is now in a status of this category (as the agent left it), and the products context agrees. */
  const placeIn = async (category: StatusCategory): Promise<void> => {
    const stored = (await tickets.findById(ticketId)).unwrap().toSnapshot();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: category, workflowVersion: 1 } })));
    statuses.set(PRODUCT, STATUS, category);
    tickets.outbox.length = 0;
  };
  const statusChanges = () => tickets.outbox.filter((e) => e.type === 'ticketing.ticket-status-changed').map((e) => [e.actor, e.payload]);
  const stateOf = async () => (await tickets.findById(ticketId)).unwrap().toSnapshot().state;

  // P18: once the reply reached the customer (never when it was only scheduled, golden rule 4), the ticket waits for them.
  describe('the ticket now waits for its customer (P18)', () => {
    it.each([StatusCategory.NEW, StatusCategory.OPEN])('moves a ticket in category %s to the product\'s waiting status, recorded as a change of status of the system', async (category) => {
      await placeIn(category);
      expect(expectOk(await apply.execute(command()))).toEqual({ applied: true });
      expect(await stateOf()).toEqual({ type: 'PRODUCT', statusId: WAITING, statusCategory: 'WAITING_CUSTOMER', workflowVersion: 1 });
      expect(statusChanges()).toEqual([
        [{ type: 'SYSTEM', id: 'reply-delivered-effects' }, { ticketId, productId: PRODUCT, fromStatusId: STATUS, toStatusId: WAITING, from: category, to: 'WAITING_CUSTOMER', workflowVersion: 1 }],
      ]);
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ firstResponseAt: deliveredAt, messageCount: 2 });
    });

    it('moves it once: a repeated ReplyDelivered and a second reply record no other change of status', async () => {
      await placeIn(StatusCategory.OPEN);
      const second = await deliveredReply();
      expectOk(await apply.execute(command()));
      expectOk(await apply.execute(command()));
      expectOk(await apply.execute(command({ messageId: second })));
      expect(statusChanges()).toHaveLength(1);
    });

    // Conservative rule (no document says otherwise): a ticket the agent parked elsewhere stays where they left it; SOLVED never moves backwards.
    it.each([StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD, StatusCategory.SOLVED])('leaves a ticket in category %s where it is, and still applies the other effects', async (category) => {
      await placeIn(category);
      expect(expectOk(await apply.execute(command()))).toEqual({ applied: true });
      expect(await stateOf()).toMatchObject({ statusId: STATUS, statusCategory: category });
      expect(statusChanges()).toEqual([]);
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ firstResponseAt: deliveredAt, messageCount: 2 });
    });

    // A system move needs no edge, but a ticket must be able to leave the status it is put in: never into one its workflow version does not know.
    /** A context of the system at `at`: what happened on the ticket between the delivery and the run of its effects. */
    const at = (iso: string) => ({ ...contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }), now: new Date(iso) });
    const customerWrites = async (iso: string): Promise<void> => {
      expectOk(await messages.save(expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: 'Still broken' }, at(iso)))));
    };

    // The handler runs after the delivery (dispatcher lag, a redelivery, a retry): the customer may have answered already, and must not wait on themselves.
    it('leaves the ticket where it is when the customer wrote after the reply was delivered, and still applies the other effects', async () => {
      await placeIn(StatusCategory.OPEN);
      await customerWrites('2026-06-01T12:06:00.000Z');
      expect(expectOk(await apply.execute(command()))).toEqual({ applied: true });
      expect(await stateOf()).toMatchObject({ statusId: STATUS, statusCategory: 'OPEN' });
      expect(statusChanges()).toEqual([]);
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ firstResponseAt: deliveredAt, messageCount: 2 });
    });

    it('still moves the ticket when the customer wrote only before the reply was delivered', async () => {
      await placeIn(StatusCategory.OPEN);
      await customerWrites('2026-06-01T12:04:59.999Z');
      expectOk(await apply.execute(command()));
      expect(await stateOf()).toMatchObject({ statusId: WAITING, statusCategory: 'WAITING_CUSTOMER' });
    });

    // An agent who moved the ticket after the delivery decided where it is: the late effects do not undo that decision.
    it('leaves the ticket where it is when its status changed after the reply was delivered', async () => {
      const OTHER_OPEN = '00000000-0000-7000-8000-0000000000c2';
      statuses.set(PRODUCT, OTHER_OPEN, StatusCategory.OPEN);
      await placeIn(StatusCategory.OPEN);
      const stored = (await tickets.findById(ticketId)).unwrap();
      expectOk(stored.transitionTo({ statusId: OTHER_OPEN, statusCategory: StatusCategory.OPEN }, at('2026-06-01T12:06:00.000Z')));
      expectOk(await tickets.save(stored));
      tickets.outbox.length = 0;
      expect(expectOk(await apply.execute(command()))).toEqual({ applied: true });
      expect(await stateOf()).toMatchObject({ statusId: OTHER_OPEN, statusCategory: 'OPEN' });
      expect(statusChanges()).toEqual([]);
    });

    it('leaves the ticket where it is when its workflow version does not reference the waiting status', async () => {
      await placeIn(StatusCategory.OPEN);
      workflows = new FakeWorkflowDirectory();
      apply = new ApplyReplyDeliveredEffects({ tickets, messages, statuses, workflows, unitOfWork: new InMemoryUnitOfWork(), contexts, sla: slaKeeper(), escalations: new FakeOpenEscalationsReader() });
      expect(expectOk(await apply.execute(command()))).toEqual({ applied: true });
      expect(await stateOf()).toMatchObject({ statusId: STATUS, statusCategory: 'OPEN' });
      expect(statusChanges()).toEqual([]);
    });
  });

  it('answers "not found" for a ticket that does not exist', async () => {
    expectErr(await apply.execute(command({ ticketId: '00000000-0000-7000-8000-000000000999' })), TicketNotFoundError);
  });

  describe('SLA clocks (ADR-0058 §7-8, golden rule 4)', () => {
    it('meets the first response at the delivery of the reply, and the move to WAITING_CUSTOMER pauses the resolution', async () => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn());
      await startClocksOf(tickets, ticketId, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      clock.advance({ minutes: 10 }); // the effects run after the delivery (12:05), at 12:10
      const withSla = new ApplyReplyDeliveredEffects({ tickets, messages, statuses, workflows, unitOfWork: new InMemoryUnitOfWork(), contexts, sla: slaKeeper(terms), escalations: new FakeOpenEscalationsReader() });
      expect(expectOk(await withSla.execute(command()))).toEqual({ applied: true });
      const clocks = (await tickets.findById(ticketId)).unwrap().slaClocks;
      expect(clocks?.firstResponse).toMatchObject({ state: 'STOPPED', elapsedMinutes: 5, metAt: deliveredAt });
      expect(clocks?.resolution).toMatchObject({ state: 'PAUSED', elapsedMinutes: 10, dueAt: null });
    });
  });

  // ADR-0058 §3 (D11): while the ticket is escalated a delivered reply does not move it to WAITING_CUSTOMER, so the agent marks the reply that waits for the
  // customer; the pause starts with its delivery, never when it was scheduled, and the status does not change.
  describe('a reply marked «Esperar respuesta del cliente» (ADR-0058 §3)', () => {
    const HOLD = '00000000-0000-7000-8000-0000000000c5';
    let escalations: FakeOpenEscalationsReader;
    let withSla: ApplyReplyDeliveredEffects;

    beforeEach(async () => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn());
      escalations = new FakeOpenEscalationsReader();
      withSla = new ApplyReplyDeliveredEffects({ tickets, messages, statuses, workflows, unitOfWork: new InMemoryUnitOfWork(), contexts, sla: slaKeeper(terms), escalations });
      const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      await startClocksOf(tickets, ticketId, ctx);
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(ticket.transitionTo({ statusId: HOLD, statusCategory: StatusCategory.ON_HOLD }, ctx)); // the escalation window put it in INTERNAL_REVIEW
      expectOk(await tickets.save(ticket));
      statuses.set(PRODUCT, HOLD, StatusCategory.ON_HOLD);
      clock.advance({ minutes: 10 });
    });
    const ticketNow = async () => (await tickets.findById(ticketId)).unwrap();

    it('pauses both clocks on the delivery of the marked reply while the ticket has open escalations; the status stays', async () => {
      escalations.open(ticketId);
      expectOk(await withSla.execute(command({ messageId: await deliveredReply(true) })));
      const ticket = await ticketNow();
      expect(ticket.slaClocks).toMatchObject({ pausedForCustomerReply: true, resolution: { state: 'PAUSED', elapsedMinutes: 10 } });
      expect(ticket.ticketState).toMatchObject({ statusId: HOLD, statusCategory: 'ON_HOLD' });
    });

    it('pauses nothing for a reply without the mark: an update such as «we are still looking» leaves the clocks running', async () => {
      escalations.open(ticketId);
      expectOk(await withSla.execute(command()));
      expect((await ticketNow()).slaClocks).toMatchObject({ pausedForCustomerReply: false, resolution: { state: 'RUNNING' } });
    });

    it('pauses nothing when the escalations closed before the reply was delivered: the ticket is no longer escalated', async () => {
      expectOk(await withSla.execute(command({ messageId: await deliveredReply(true) })));
      expect((await ticketNow()).slaClocks).toMatchObject({ pausedForCustomerReply: false, resolution: { state: 'RUNNING' } });
    });

    it('pauses nothing when the customer already wrote after the delivery: they answered', async () => {
      escalations.open(ticketId);
      const messageId = await deliveredReply(true);
      const deliveredAtNow = clock.now();
      clock.advance({ minutes: 1 });
      const asJane = contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } });
      expectOk(await messages.save(expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: 'Here it is' }, asJane))));
      expectOk(await withSla.execute(command({ messageId, deliveredAt: deliveredAtNow })));
      expect((await ticketNow()).slaClocks).toMatchObject({ pausedForCustomerReply: false, resolution: { state: 'RUNNING' } });
    });
  });
});
