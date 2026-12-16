import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { followUpPorts } from '../../../../test/support/follow-up-ports.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidMessageDataError, MessageNotAllowedError, NoteNotAllowedError, ProductNotAcceptingTicketsError, TicketNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';
import { Message } from '../../domain/message.js';
import { AddCustomerMessage } from '../add-customer-message.js';
import { AddInternalNote } from '../add-internal-note.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const REOPEN = '00000000-0000-7000-8000-0000000000c3'; // the status of the product that holds the REOPEN role (ADR-0035)
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SECRET_BODY = 'My card ends in 4242, call me on +56 9 8765 4321, jane@acme.example.com';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; tenantAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: options.tenantAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const customer = (contactId = JANE, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' };
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:create', 'tickets:read'] };

describe('the messages of a ticket: AddCustomerMessage and AddInternalNote (docs/03, docs/04)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let statuses: FakeStatusDirectory;
  let workflows: FakeWorkflowDirectory;
  let logger: FakeAppLogger;
  let addCustomerMessage: AddCustomerMessage;
  let addInternalNote: AddInternalNote;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.NEW);
    statuses.setReopen(PRODUCT, REOPEN);
    workflows = new FakeWorkflowDirectory();
    workflows.reference(PRODUCT, 1, REOPEN);
    logger = new FakeAppLogger();
    const uow = new InMemoryUnitOfWork();
    addCustomerMessage = new AddCustomerMessage(tickets, messages, statuses, new TicketAccessPolicy(), uow, contexts, workflows, logger, followUpPorts(ids), slaKeeper());
    addInternalNote = new AddInternalNote(tickets, messages, statuses, new TicketAccessPolicy(), uow, contexts);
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
        contexts.create({ actor: customer() }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    tickets.outbox.length = 0;
  });

  const snapshot = async () => (await tickets.findById(ticketId)).unwrap().toSnapshot();
  const nothingWritten = async (): Promise<void> => {
    expect(messages.outbox).toEqual([]);
    expect(await messages.findByTicket(ticketId)).toEqual([]);
    expect(tickets.outbox).toEqual([]);
    expect((await snapshot()).version).toBe(1);
  };

  describe('AddCustomerMessage (the contact who owns the ticket, on their own ticket)', () => {
    it('adds a PUBLIC message written by the contact, counts it and moves lastMessageAt, announcing it once', async () => {
      clock.advance({ minutes: 7 });
      const { messageId } = expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: SECRET_BODY, correlationId: 'corr-9' }));
      const [stored] = await messages.findByTicket(ticketId);
      expect(stored?.toSnapshot()).toMatchObject({ id: messageId, visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, body: SECRET_BODY, createdAt: clock.now() });
      expect(await snapshot()).toMatchObject({ version: 2, messageCount: 2, lastMessageAt: clock.now(), assigneeId: null });
      expect(messages.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['ticketing.customer-message-added', { type: 'CONTACT', id: JANE }, 'corr-9', { ticketId, productId: PRODUCT, messageId, visibility: 'PUBLIC' }],
      ]);
      expect(tickets.outbox).toEqual([]); // the counters change; the message is what is announced
    });

    it('finds the ticket whatever the letter case of its id', async () => {
      expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId: ticketId.toUpperCase(), body: 'hola' }));
    });

    // A message moves nothing, except on a SOLVED ticket (ADR-0035, below).
    it.each([StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD])(
      'takes a message on a ticket of category %s and does not move it',
      async (category) => {
        statuses.set(PRODUCT, STATUS, category);
        expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'hola' }));
        expect((await snapshot()).state).toEqual({ type: 'PRODUCT', statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 }); // a message moves nothing: the status and its category stay
        expect(tickets.outbox).toEqual([]);
      },
    );

    // ADR-0035 §1: the customer's "sigue sin andar" reopens the ticket, in the same transaction, as the system and outside the edges of the workflow.
    describe('on a SOLVED ticket (ADR-0035: the message is added and the ticket goes back to OPEN, as the system)', () => {
      const SOLVED_STATE = { type: 'PRODUCT', statusId: STATUS, statusCategory: 'SOLVED', workflowVersion: 1 } as const;
      /** The stored ticket is moved to SOLVED the way a transition would leave it (the status in the catalog and the ticket's own copy of its category), assigned to Ada. */
      const solve = async (): Promise<void> => {
        statuses.set(PRODUCT, STATUS, StatusCategory.SOLVED);
        const stored = (await tickets.findById(ticketId)).unwrap();
        expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored.toSnapshot(), state: SOLVED_STATE, assigneeId: ADA })));
        tickets.outbox.length = 0;
      };

      it('adds the message and moves the ticket to the status with the REOPEN role, in category OPEN, on the workflow version it runs on', async () => {
        await solve();
        clock.advance({ minutes: 2 });
        const { messageId } = expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: SECRET_BODY, correlationId: 'corr-7' }));
        expect((await snapshot()).state).toEqual({ type: 'PRODUCT', statusId: REOPEN, statusCategory: 'OPEN', workflowVersion: 1 });
        expect((await messages.findByTicket(ticketId, { visibility: 'PUBLIC' })).map((m) => m.id)).toContain(messageId);
        expect(await snapshot()).toMatchObject({ messageCount: 2, lastMessageAt: clock.now() });
      });

      it('keeps the assignee and the owner team', async () => {
        await solve();
        expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'sigue sin andar' }));
        expect(await snapshot()).toMatchObject({ assigneeId: ADA, ownerTeamId: TEAM, productId: PRODUCT });
      });

      it('records ticket-reopened as the SYSTEM, in the correlation of the message, naming the message by id, and the message keeps the customer as its actor', async () => {
        await solve();
        const { messageId } = expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: SECRET_BODY, correlationId: 'corr-7' }));
        expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
          ['ticketing.ticket-reopened', { type: 'SYSTEM', id: 'customer-message' }, 'corr-7', { ticketId, productId: PRODUCT, fromStatusId: STATUS, toStatusId: REOPEN, from: 'SOLVED', to: 'OPEN', workflowVersion: 1, messageId, resolutionCycle: 0 }],
        ]);
        expect(messages.outbox.map((e) => [e.type, e.actor, e.correlationId])).toEqual([['ticketing.customer-message-added', { type: 'CONTACT', id: JANE }, 'corr-7']]);
      });

      it('goes through no edge, condition or validator of the workflow: the version need not have an edge from SOLVED, and no escalation is asked about', async () => {
        await solve(); // the fake workflow has no edge at all
        expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'hola' }));
        expect((await snapshot()).state).toMatchObject({ statusId: REOPEN });
      });

      it('finds the status by the role the product gave it, whatever it is called: it asks the directory, and moves to what it answers', async () => {
        await solve();
        const other = '00000000-0000-7000-8000-0000000000c4';
        statuses.setReopen(PRODUCT, other);
        expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'hola' }));
        expect((await snapshot()).state).toMatchObject({ statusId: other, statusCategory: 'OPEN' });
      });

      // Versions published before the rule may not know the status: the ticket is reopened anyway (the customer is not to pay for it) and it is reported.
      it('reopens it anyway when the workflow version it runs on does not reference that status, and reports it once the transaction committed, with ids only', async () => {
        await solve();
        const unaware = new FakeWorkflowDirectory(); // knows no edge: version 1 does not reference the status
        const uow = new InMemoryUnitOfWork();
        const withoutRule = new AddCustomerMessage(tickets, messages, statuses, new TicketAccessPolicy(), uow, contexts, unaware, logger, followUpPorts(ids), slaKeeper());
        expectOk(await withoutRule.execute({ actor: customer(), ticketId, body: SECRET_BODY }));
        expect((await snapshot()).state).toMatchObject({ statusId: REOPEN, statusCategory: 'OPEN' });
        expect(logger.warnings).toEqual([{ event: 'ticket_reopened_outside_its_workflow', fields: { ticketId, productId: PRODUCT, workflowVersion: 1 } }]);
      });

      it('does not report a ticket whose version knows the status, and reports nothing when the message was refused', async () => {
        await solve();
        expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId, body: '' }), InvalidMessageDataError);
        expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'hola' }));
        expect(logger.warnings).toEqual([]);
      });

      // The report is made after the commit, so a reopening that was rolled back reports nothing. It only means something when the report WOULD be made: the
      // version of the ticket does not reference the status (the unaware directory), as in the test above. With the aware directory of this suite the logger is empty
      // whatever the use case does, and an `afterCommit` that ran at once would pass unnoticed.
      it('writes nothing when the ticket cannot be saved (a concurrent modification): it stays SOLVED, with no message, no event and no report of a reopening that did not happen', async () => {
        await solve();
        const unaware = new AddCustomerMessage(tickets, messages, statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, new FakeWorkflowDirectory(), logger, followUpPorts(ids), slaKeeper());
        const save = vi.spyOn(tickets, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Ticket', ticketId)));
        expectErr(await unaware.execute({ actor: customer(), ticketId, body: 'hola' }), ConcurrencyError);
        expect((await snapshot()).state).toMatchObject({ statusId: STATUS, statusCategory: 'SOLVED' });
        expect([messages.outbox, tickets.outbox, logger.warnings]).toEqual([[], [], []]);
        // The control: the same use case, once the store works, does report it (so the empty logger above is the rollback's doing).
        save.mockRestore();
        expectOk(await unaware.execute({ actor: customer(), ticketId, body: 'hola' }));
        expect(logger.warnings.map((w) => w.event)).toEqual(['ticket_reopened_outside_its_workflow']);
      });

      it('is a fault, not an outcome, when the product has no status with the REOPEN role: its catalog cannot be like that', async () => {
        await solve();
        const bare = new FakeStatusDirectory();
        bare.set(PRODUCT, STATUS, StatusCategory.SOLVED);
        const broken = new AddCustomerMessage(tickets, messages, bare, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, workflows, logger, followUpPorts(ids), slaKeeper());
        await expect(broken.execute({ actor: customer(), ticketId, body: 'hola' })).rejects.toThrow(/reopen status/);
      });

      it('does not let anybody but the customer who owns it write: another contact, a service and an agent do not reopen it', async () => {
        await solve();
        expectErr(await addCustomerMessage.execute({ actor: customer(JOHN), ticketId, body: 'x' }), TicketNotFoundError);
        expectErr(await addCustomerMessage.execute({ actor: service, ticketId, body: 'x' }), TicketNotFoundError);
        expectErr(await addCustomerMessage.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: 'x' }), MessageNotAllowedError);
        expect((await snapshot()).state).toMatchObject({ statusCategory: 'SOLVED' });
      });

      it('never puts the body, the address or the name in the event or the report', async () => {
        await solve();
        expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: SECRET_BODY }));
        const text = JSON.stringify([tickets.outbox, logger.warnings]);
        for (const secret of ['4242', '8765', 'jane@', SECRET_BODY, 'Jane Doe']) expect(text).not.toContain(secret);
      });
    });

    // A CLOSED ticket is immutable (ADR-0035 section 2): its customer's message goes to a follow-up, which `customer-message-conversation.spec.ts` covers. Here the
    // product takes no tickets (the ports of this spec offer none), so there is nowhere to put it, and the closed ticket takes nothing in any case.
    it('never puts a message in a CLOSED ticket: with nowhere to open a follow-up it is refused, writing nothing', async () => {
      statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
      expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'hola' }), ProductNotAcceptingTicketsError);
      await nothingWritten();
    });

    it.each([
      ['another contact', customer(JOHN)],
      ['the same contact in another product (the token of one product opens nothing of another)', customer(JANE, OTHER_PRODUCT)],
      ['a service, even with tickets:read', service],
      ['the system', system],
      ['an agent of a specialist team', agent(GRACE, 'AGENT', [SPECIALISTS])],
      ['a platform admin without a membership', agent(GRACE, null, [], { tenantAdmin: true })],
      ['an agent of another product', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
    ])('tells %s that the ticket does not exist, so nobody learns which tickets there are', async (_, actor) => {
      expectErr(await addCustomerMessage.execute({ actor, ticketId, body: 'hola' }), TicketNotFoundError);
      await nothingWritten();
    });

    it('tells an agent that sees the ticket that a customer message is the customer\'s to write: golden rule 1 keeps every public voice of the agent in ReplyToCustomer', async () => {
      expectErr(await addCustomerMessage.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: 'hola' }), MessageNotAllowedError);
      expectErr(await addCustomerMessage.execute({ actor: agent(GRACE, 'PRODUCT_ADMIN', []), ticketId, body: 'hola' }), MessageNotAllowedError);
      await nothingWritten();
    });

    it.each([['an unknown ticket', '00000000-0000-7000-8000-0000000000ff'], ['an id that is not a UUID', 'IBU-1']])('does not find %s', async (_, id) => {
      expect(expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId: id, body: 'hola' }), TicketNotFoundError).message).not.toContain(id); // what the caller typed is not repeated: it can be an address
    });

    it.each([['an empty body', ''], ['a body of blanks', '  \n '], ['a body over the maximum', 'x'.repeat(20_001)], ['a NUL character', 'a\u0000b']])('refuses %s, writing nothing', async (_, body) => {
      expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId, body }), InvalidMessageDataError);
      await nothingWritten();
    });

    it('hands a concurrent modification of the ticket back, and writes no message', async () => {
      vi.spyOn(tickets, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Ticket', ticketId)));
      expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'hola' }), ConcurrencyError);
      expect(await messages.findByTicket(ticketId)).toEqual([]);
    });

    it('never puts the body, the address or the name in an event or in an error', async () => {
      expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: SECRET_BODY }));
      const refused = expectErr(await addCustomerMessage.execute({ actor: customer(), ticketId, body: `${SECRET_BODY}\u0000` }), InvalidMessageDataError);
      const text = JSON.stringify([messages.outbox, tickets.outbox, refused.message]);
      for (const secret of ['4242', '8765', 'jane@', SECRET_BODY, 'Jane Doe']) expect(text).not.toContain(secret);
    });
  });

  describe('AddInternalNote (an agent that sees the ticket)', () => {
    it.each([
      ['an AGENT of the owner team', agent(ADA, 'AGENT', [TEAM])],
      ['a SUPERVISOR outside the owner team (they see every team of the product)', agent(GRACE, 'SUPERVISOR', [])],
      ['a PRODUCT_ADMIN outside the owner team', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ])('lets %s add an INTERNAL note, counted and announced as a note', async (_, actor) => {
      clock.advance({ minutes: 3 });
      const { messageId } = expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor, ticketId, body: SECRET_BODY, correlationId: 'corr-3' }));
      const [stored] = await messages.findByTicket(ticketId);
      expect(stored?.toSnapshot()).toMatchObject({ id: messageId, visibility: 'INTERNAL', author: { type: 'AGENT', id: (actor as { agentId: string }).agentId }, body: SECRET_BODY, createdAt: clock.now() });
      expect(await snapshot()).toMatchObject({ version: 2, messageCount: 2, lastMessageAt: clock.now() });
      expect(messages.outbox.map((e) => [e.type, e.correlationId, e.payload])).toEqual([['ticketing.internal-note-added', 'corr-3', { ticketId, productId: PRODUCT, messageId, visibility: 'INTERNAL' }]]);
    });

    // ADR-0156 §11: a note an assistant wrote for the agent keeps the client, as the reply does; the author stays the agent and no event payload names it.
    it('keeps the MCP client the agent acted through on the note and on its event, and none otherwise', async () => {
      const through = { ...agent(ADA, 'AGENT', [TEAM]), viaMcpClient: 'claude' } as const;
      const { messageId } = expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: through, ticketId, body: SECRET_BODY, correlationId: 'corr-4' }));
      const own = expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: SECRET_BODY }));
      const [first, second] = (await messages.findByTicket(ticketId)).filter((message) => message.visibility === 'INTERNAL');
      expect(first?.toSnapshot()).toMatchObject({ id: messageId, author: { type: 'AGENT', id: ADA }, viaMcpClient: 'claude' });
      expect(second?.toSnapshot()).not.toHaveProperty('viaMcpClient');
      expect(second?.id).toBe(own.messageId);
      expect(messages.outbox.map((event) => [event.actor, event.payload])).toEqual([
        [{ type: 'AGENT', id: ADA, viaMcpClient: 'claude' }, { ticketId, productId: PRODUCT, messageId, visibility: 'INTERNAL' }],
        [{ type: 'AGENT', id: ADA }, { ticketId, productId: PRODUCT, messageId: own.messageId, visibility: 'INTERNAL' }],
      ]);
    });

    // Golden rule 2: what the customer reads is asked for as PUBLIC and the note is never in it.
    it('is never part of what the customer reads', async () => {
      expectOk(await addCustomerMessage.execute({ actor: customer(), ticketId, body: 'visible to everybody' }));
      expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: 'internal only' }));
      expect((await messages.findByTicket(ticketId, { visibility: 'PUBLIC' })).map((m) => m.toSnapshot().body)).toEqual(['visible to everybody']);
    });

    it.each([
      ['an AGENT of a specialist team: they work on escalations, not on the ticket', agent(GRACE, 'AGENT', [SPECIALISTS])],
      ['a platform admin without a membership', agent(GRACE, null, [], { tenantAdmin: true })],
      ['an AGENT of another product, even in a team with the same id', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
      ['a service', service],
      ['the system', system],
      ['a contact that does not own the ticket', customer(JOHN)],
    ])('tells %s that the ticket does not exist', async (_, actor) => {
      expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor, ticketId, body: 'x' }), TicketNotFoundError);
      await nothingWritten();
    });

    // ADR-0063 §7: the current assignee works the ticket like its owner team, whatever their team, and only while they have it.
    it('lets the current assignee of another team of the product add a note, and stops as soon as the ticket is on somebody else', async () => {
      const grace = agent(GRACE, 'AGENT', [SPECIALISTS]);
      const assignTo = async (agentId: string | null): Promise<void> => {
        const ticket = (await tickets.findById(ticketId)).unwrap();
        const ctx = contexts.create({ actor: agent(ADA, 'AGENT', [TEAM]) });
        expectOk(agentId === null ? ticket.unassign(StatusCategory.NEW, ctx) : ticket.assign(agentId, StatusCategory.NEW, ctx));
        expectOk(await tickets.save(ticket));
      };
      await assignTo(GRACE);
      expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: grace, ticketId, body: SECRET_BODY }));
      await assignTo(ADA);
      expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: grace, ticketId, body: 'x' }), TicketNotFoundError);
      await assignTo(null);
      expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: grace, ticketId, body: 'x' }), TicketNotFoundError);
      expect((await messages.findByTicket(ticketId)).map((m) => m.toSnapshot().author)).toEqual([{ type: 'AGENT', id: GRACE }]);
    });

    it('tells the contact who owns the ticket that notes are not theirs: they know it exists, so this is a refusal, not "not found"', async () => {
      expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: customer(), ticketId, body: 'x' }), NoteNotAllowedError);
      await nothingWritten();
    });

    // ADR-0085 §3, §5: a rule leaves notes on the tickets of its product only, authored by the rule (never an agent); elsewhere the ticket does not exist.
    it('takes a note by an automation of the ticket\'s product, authored by its rule and announced as the rule', async () => {
      const RULE = '00000000-0000-7000-8000-0000000000f1';
      const automation: ActorRef = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: RULE };
      const { messageId } = expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: automation, ticketId, body: 'Revisar la factura', correlationId: 'automation:x' }));
      const [stored] = await messages.findByTicket(ticketId);
      expect(stored?.toSnapshot()).toMatchObject({ id: messageId, visibility: 'INTERNAL', author: { type: 'AUTOMATION', id: RULE }, body: 'Revisar la factura' });
      expect(messages.outbox.map((e) => [e.type, e.actor, e.correlationId])).toEqual([['ticketing.internal-note-added', { type: 'AUTOMATION', id: RULE }, 'automation:x']]);
    });

    it('takes the note of an automation once per id it names: the same note asked again writes nothing and says so', async () => {
      const automation: ActorRef = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: '00000000-0000-7000-8000-0000000000f1' };
      const noteId = '00000000-0000-7000-8000-0000000000f8';
      expect(expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: automation, ticketId, body: 'Revisar', noteId }))).toEqual({ messageId: noteId });
      messages.outbox.length = 0;
      expect(expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: automation, ticketId, body: 'Revisar', noteId }))).toEqual({ messageId: noteId, alreadyAdded: true });
      expect(await messages.findByTicket(ticketId)).toHaveLength(1);
      expect(messages.outbox).toEqual([]);
    });

    it('refuses the note of an automation whose derived id is not a UUID, writing nothing', async () => {
      const automation: ActorRef = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: '00000000-0000-7000-8000-0000000000f1' };
      expect(expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: automation, ticketId, body: 'Revisar', noteId: 'note-1' }), InvalidMessageDataError).field).toBe('messageId');
      await nothingWritten();
    });

    it('refuses the note of an automation whose id another ticket\'s message holds: never "already added", never a retry, the other message untouched', async () => {
      const automation: ActorRef = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: '00000000-0000-7000-8000-0000000000f1' };
      const noteId = '00000000-0000-7000-8000-0000000000f8';
      const otherTicketId = '00000000-0000-7000-8000-0000000000e1';
      const ctx = contexts.create({ actor: automation });
      expectOk(await messages.save(expectOk(Message.automationNote({ id: noteId, ticketId: otherTicketId, productId: PRODUCT, ruleId: '00000000-0000-7000-8000-0000000000f1', body: 'Other' }, ctx))));
      messages.outbox.length = 0;
      expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: automation, ticketId, body: 'Revisar', noteId }), NoteNotAllowedError);
      await nothingWritten();
      expect((await messages.findById(noteId)).unwrap().toSnapshot()).toMatchObject({ ticketId: otherTicketId, body: 'Other', version: 1 });
    });

    it('does not find the ticket for an automation of another product, and refuses files or an e-mail from one', async () => {
      const automation = (productId: string): ActorRef => ({ type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId, ruleId: '00000000-0000-7000-8000-0000000000f1' });
      expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: automation(OTHER_PRODUCT), ticketId, body: 'x' }), TicketNotFoundError);
      expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: automation(PRODUCT), ticketId, body: 'x', attachmentIds: ['00000000-0000-7000-8000-0000000000f7'] }), NoteNotAllowedError);
      await nothingWritten();
    });

    // ADR-0126 §2: the actor of an integration leaves the fixed note of a refused change on a ticket of its product, authored by the integration, once per id.
    describe('by an INTEGRATION actor', () => {
      const CONNECTION = '00000000-0000-7000-8000-00000000c0c1';
      const integration = (productId = PRODUCT): ActorRef => ({ type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId, connectionId: CONNECTION });
      const NOTE = '00000000-0000-7000-8000-0000000000f9';

      it('takes the note on a ticket of its product, authored and announced as the integration, once per id', async () => {
        expect(expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: integration(), ticketId, body: 'Linear note', noteId: NOTE, correlationId: 'linear:x' }))).toEqual({ messageId: NOTE });
        const [stored] = await messages.findByTicket(ticketId);
        expect(stored?.toSnapshot()).toMatchObject({ id: NOTE, visibility: 'INTERNAL', author: { type: 'INTEGRATION', id: CONNECTION }, body: 'Linear note' });
        expect(messages.outbox.map((e) => [e.type, e.actor, e.correlationId])).toEqual([['ticketing.internal-note-added', { type: 'INTEGRATION', id: CONNECTION }, 'linear:x']]);
        messages.outbox.length = 0;

        expect(expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: integration(), ticketId, body: 'Linear note', noteId: NOTE }))).toEqual({ messageId: NOTE, alreadyAdded: true });
        expect(await messages.findByTicket(ticketId)).toHaveLength(1);
        expect(messages.outbox).toEqual([]);
      });

      it('does not find a ticket of another product, and refuses files, an e-mail or a note without its id', async () => {
        expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: integration(OTHER_PRODUCT), ticketId, body: 'x', noteId: NOTE }), TicketNotFoundError);
        expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: integration(), ticketId, body: 'x', noteId: NOTE, attachmentIds: ['00000000-0000-7000-8000-0000000000f7'] }), NoteNotAllowedError);
        expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: integration(), ticketId, body: 'x' }), NoteNotAllowedError);
        await nothingWritten();
      });
    });

    it('refuses a note on a CLOSED ticket (it is immutable), writing nothing', async () => {
      statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
      expect(expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: 'x' }), TicketNotModifiableError).reason).toBe('CLOSED');
      await nothingWritten();
    });

    it.each([['an empty body', ''], ['a body of blanks', ' '], ['a body over the maximum', 'x'.repeat(20_001)]])('refuses %s, writing nothing', async (_, body) => {
      expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body }), InvalidMessageDataError);
      await nothingWritten();
    });

    it('does not find an unknown ticket or an id that is not a UUID', async () => {
      expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: agent(ADA, 'AGENT', [TEAM]), ticketId: '00000000-0000-7000-8000-0000000000ff', body: 'x' }), TicketNotFoundError);
      expectErr(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: agent(ADA, 'AGENT', [TEAM]), ticketId: 'IBU-1', body: 'x' }), TicketNotFoundError);
    });

    it('never puts the body in an event or in an error', async () => {
      expectOk(await addInternalNote.execute({ bodyFormat: 'PLAIN', actor: agent(ADA, 'AGENT', [TEAM]), ticketId, body: SECRET_BODY }));
      const text = JSON.stringify([messages.outbox, tickets.outbox]);
      for (const secret of ['4242', '8765', 'jane@', SECRET_BODY]) expect(text).not.toContain(secret);
    });
  });
});
