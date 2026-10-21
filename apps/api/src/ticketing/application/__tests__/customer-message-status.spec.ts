import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeContactDirectory, FakeProductIntakeDirectory, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper, FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { AddCustomerMessage } from '../add-customer-message.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const REOPEN = '00000000-0000-7000-8000-0000000000c3';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/**
 * P18: a customer who writes on a ticket that waited for them (WAITING_CUSTOMER) puts it back to work, in the OPEN status with the product's REOPEN role,
 * as a change of status of the SYSTEM, whether the message came from the widget or by e-mail. Only from WAITING_CUSTOMER (conservative: no document lets a
 * customer move a ticket the agent parked elsewhere); SOLVED keeps its own reopening (ADR-0035, `ticket-messages.spec.ts`).
 */
describe('AddCustomerMessage on a ticket that waited for its customer (P18)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let workflows: FakeWorkflowDirectory;
  let logger: FakeAppLogger;
  let addCustomerMessage: AddCustomerMessage;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.setReopen(PRODUCT, REOPEN);
    workflows = new FakeWorkflowDirectory();
    workflows.reference(PRODUCT, 1, REOPEN);
    logger = new FakeAppLogger();
    const contacts = new FakeContactDirectory(ids);
    addCustomerMessage = new AddCustomerMessage(tickets, new InMemoryMessageRepository(), statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, workflows, logger, {
      intake: new FakeProductIntakeDirectory(),
      numbers: new InMemoryTicketNumberSequence(),
      contacts,
    }, slaKeeper());
  });

  /** A ticket of Jane, as the store hands it back, in a status of this category (the products context agrees); the events of storing it are dropped. */
  const storeIn = async (category: StatusCategory): Promise<Ticket> => {
    statuses.set(PRODUCT, STATUS, category);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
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
        contexts.create({ actor: customer }),
      ),
    );
    const ticket = Ticket.fromSnapshot({ ...opened.toSnapshot(), version: 0, assigneeId: ADA, state: { type: 'PRODUCT', statusId: STATUS, statusCategory: category, workflowVersion: 1 } });
    expectOk(await tickets.save(ticket));
    tickets.outbox.length = 0;
    return ticket;
  };
  const statusEvents = () => tickets.outbox.filter((e) => e.type.startsWith('ticketing.ticket-')).map((e) => [e.type, e.actor, e.payload]);
  const stateOf = async (ticketId: string) => (await tickets.findById(ticketId)).unwrap().toSnapshot();
  const byWidget = (ticketId: string) => addCustomerMessage.execute({ actor: customer, ticketId, body: 'Here is the data you asked for' });
  const byEmail = (ticketId: string) =>
    addCustomerMessage.receiveEmail({
      ctx: contexts.create({ actor: customer }),
      contactId: JANE,
      ticketId,
      body: 'Here is the data you asked for',
      email: { messageId: `reply-${ids.next()}@mail.example.com`, senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages: [] },
      files: { attachmentIds: [], link: () => Promise.resolve() },
    });

  it.each([
    ['the widget', byWidget],
    ['an e-mail', byEmail],
  ])('moves a WAITING_CUSTOMER ticket to the REOPEN status by %s, keeping its assignee, as a change of status of the system', async (_, write) => {
    const ticket = await storeIn(StatusCategory.WAITING_CUSTOMER);
    expectOk(await write(ticket.id));
    expect(await stateOf(ticket.id)).toMatchObject({ assigneeId: ADA, ownerTeamId: TEAM, state: { type: 'PRODUCT', statusId: REOPEN, statusCategory: 'OPEN', workflowVersion: 1 } });
    expect(statusEvents()).toEqual([
      [
        'ticketing.ticket-status-changed',
        { type: 'SYSTEM', id: 'customer-message' },
        { ticketId: ticket.id, productId: PRODUCT, fromStatusId: STATUS, toStatusId: REOPEN, from: 'WAITING_CUSTOMER', to: 'OPEN', workflowVersion: 1 },
      ],
    ]);
  });

  it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.ON_HOLD])('leaves a ticket in category %s where it is: the message is only added', async (category) => {
    const ticket = await storeIn(category);
    expectOk(await byWidget(ticket.id));
    expect((await stateOf(ticket.id)).state).toMatchObject({ statusId: STATUS, statusCategory: category });
    expect(statusEvents()).toEqual([]);
  });

  it('still reopens a SOLVED ticket the ADR-0035 way, not as a change of status', async () => {
    const ticket = await storeIn(StatusCategory.SOLVED);
    expectOk(await byWidget(ticket.id));
    expect(statusEvents().map(([type]) => type)).toEqual(['ticketing.ticket-reopened']);
  });

  // Like the reopening (ADR-0035): the customer is not to pay for an admin's old version; the move happens and is reported, with ids only.
  it('moves the ticket anyway when its workflow version does not reference the REOPEN status, and reports it after the commit', async () => {
    workflows = new FakeWorkflowDirectory();
    addCustomerMessage = new AddCustomerMessage(tickets, new InMemoryMessageRepository(), statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, workflows, logger, {
      intake: new FakeProductIntakeDirectory(),
      numbers: new InMemoryTicketNumberSequence(),
      contacts: new FakeContactDirectory(ids),
    }, slaKeeper());
    const ticket = await storeIn(StatusCategory.WAITING_CUSTOMER);
    expectOk(await byWidget(ticket.id));
    expect((await stateOf(ticket.id)).state).toMatchObject({ statusId: REOPEN, statusCategory: 'OPEN' });
    expect(logger.warnings).toContainEqual({ event: 'ticket_reopened_outside_its_workflow', fields: { ticketId: ticket.id, productId: PRODUCT, workflowVersion: 1 } });
  });

  // Like the late effects of a delivered reply, which skip a product without a waiting status: the customer's message is never lost for a catalog of ours.
  it('adds the message and leaves the ticket waiting when the product has no REOPEN status, and reports it after the commit', async () => {
    statuses = new FakeStatusDirectory();
    const messages = new InMemoryMessageRepository();
    addCustomerMessage = new AddCustomerMessage(tickets, messages, statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, workflows, logger, {
      intake: new FakeProductIntakeDirectory(),
      numbers: new InMemoryTicketNumberSequence(),
      contacts: new FakeContactDirectory(ids),
    }, slaKeeper());
    const ticket = await storeIn(StatusCategory.WAITING_CUSTOMER);
    const { messageId } = expectOk(await byWidget(ticket.id));
    expect((await messages.findById(messageId)).isSome()).toBe(true);
    expect(await stateOf(ticket.id)).toMatchObject({ messageCount: 2, state: { statusId: STATUS, statusCategory: 'WAITING_CUSTOMER' } });
    expect(statusEvents()).toEqual([]);
    expect(logger.warnings).toContainEqual({ event: 'ticket_resume_status_missing', fields: { ticketId: ticket.id, productId: PRODUCT } });
  });

  describe('SLA clocks (ADR-0058 §3, §8)', () => {
    const withSla = (intake = new FakeProductIntakeDirectory(), contacts = new FakeContactDirectory(ids)) => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn());
      return new AddCustomerMessage(tickets, new InMemoryMessageRepository(), statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, workflows, logger, { intake, numbers: new InMemoryTicketNumberSequence(), contacts }, slaKeeper(terms));
    };
    const clocksOf = async (ticketId: string) => (await tickets.findById(ticketId)).unwrap().slaClocks;

    it('resumes the clocks of a ticket that waited for its customer: the wait does not count', async () => {
      const ticket = await storeIn(StatusCategory.WAITING_CUSTOMER);
      await startClocksOf(tickets, ticket.id, contexts.create({ actor: customer }));
      clock.advance({ minutes: 120 });
      expectOk(await withSla().execute({ actor: customer, ticketId: ticket.id, body: 'Here it is' }));
      expect(await clocksOf(ticket.id)).toMatchObject({ resolution: { state: 'RUNNING', elapsedMinutes: 0, since: clock.now() } });
    });

    it('ends the pause of a reply marked «Esperar respuesta del cliente»: the customer wrote (the status does not change)', async () => {
      const ticket = await storeIn(StatusCategory.ON_HOLD);
      const ctx = contexts.create({ actor: customer });
      await startClocksOf(tickets, ticket.id, ctx);
      const marked = (await tickets.findById(ticket.id)).unwrap();
      marked.pauseSlaUntilCustomerWrites();
      marked.keepSlaClocks(slaOn(), ctx);
      expectOk(await tickets.save(marked));
      clock.advance({ minutes: 90 });
      expectOk(await withSla().execute({ actor: customer, ticketId: ticket.id, body: 'Here it is' }));
      expect(await clocksOf(ticket.id)).toMatchObject({ pausedForCustomerReply: false, resolution: { state: 'RUNNING', elapsedMinutes: 0, since: clock.now() } });
      expect((await stateOf(ticket.id)).state).toMatchObject({ statusId: STATUS, statusCategory: 'ON_HOLD' });
    });

    it('gives the follow-up of a CLOSED ticket its own clocks, from its own creation', async () => {
      const intake = new FakeProductIntakeDirectory();
      intake.offer({ productId: PRODUCT, prefix: 'FUP', ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1 }); // a prefix of its own: the stored ticket is IBU-1
      const contacts = new FakeContactDirectory(ids);
      contacts.add({ contactId: JANE, email: 'jane@acme.example.com', displayName: 'Jane Doe' });
      const closed = await storeIn(StatusCategory.CLOSED);
      clock.advance({ minutes: 5 });
      const { ticketId } = expectOk(await withSla(intake, contacts).execute({ actor: customer, ticketId: closed.id, body: 'It broke again' }));
      expect(ticketId).not.toBe(closed.id);
      expect(await clocksOf(ticketId)).toMatchObject({ firstResponse: { state: 'RUNNING', since: clock.now() } });
    });
  });
});
