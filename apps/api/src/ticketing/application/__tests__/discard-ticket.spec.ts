import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidTicketDataError, TicketDiscardNotAllowedError, TicketNotDiscardableError, TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { DiscardTicket } from '../discard-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { FakeSlaTermsDirectory, slaKeeper, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SECRET_EMAIL = 'jane.canary@acme.example.com';
const SECRET_NAME = 'Jane Canary';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; tenantAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: options.tenantAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const customer = (contactId = JANE, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });

describe('DiscardTicket (ADR-0024: members of the owner team, a product ticket in a NEW status that nobody answered in public)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let discard: DiscardTicket;
  let ticketId: string;
  let clock: FakeClock;
  const ids = new FakeIdGenerator();
  let sequence = 1041;

  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const contexts = new DefaultDomainContextFactory(clock, ids);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 3,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: SECRET_NAME, email: SECRET_EMAIL, companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: customer() }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, version: 0 })));
    tickets.outbox.length = 0;
    return opened.id;
  };
  const run = (actor: ActorRef, reason = 'SPAM', id = ticketId, correlationId?: string) => discard.execute({ actor, ticketId: id, reason, ...(correlationId === undefined ? {} : { correlationId }) });
  const unchanged = async (): Promise<void> => {
    expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ version: 1, state: { type: 'PRODUCT', statusId: STATUS } });
    expect(tickets.outbox).toEqual([]);
  };

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    discard = new DiscardTicket(tickets, messages, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, ids), slaKeeper());
    ticketId = await store();
  });

  describe('the discard', () => {
    it.each([['SPAM'], ['AUTOMATED'], ['NOT_SUPPORT']])('takes the ticket out of the workflow for the reason %s, keeping what a restore needs, and records it once', async (reason) => {
      clock.advance({ minutes: 5 });
      const result = expectOk(await run(ada, reason, ticketId, 'corr-1'));
      expect(result).toEqual({ reason, discardedAt: clock.now() });
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({
        version: 2,
        state: { type: 'DISCARDED', reason, discardedAt: clock.now(), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 3 } },
      });
      expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['ticketing.ticket-discarded', { type: 'AGENT', id: ADA }, 'corr-1', { ticketId, productId: PRODUCT, reason, previousStatusId: STATUS }],
      ]);
    });

    it('does not tell the customer: it writes no message and no event but its own, and keeps what was written', async () => {
      expectOk(await messages.save(expectOk(Message.openingMessage({ id: ids.next(), ticketId, contactId: JANE, body: 'buy now' }, new DefaultDomainContextFactory(clock, ids).create({ actor: customer() })))));
      expectOk(await run(ada));
      expect(await messages.findByTicket(ticketId)).toHaveLength(1); // it is never deleted
      expect(messages.outbox).toEqual([]);
      expect(tickets.outbox.map((e) => e.type)).toEqual(['ticketing.ticket-discarded']);
    });

    it('finds the ticket by any spelling of its id', async () => {
      expectOk(await run(ada, 'SPAM', ticketId.toUpperCase()));
    });

    it('never puts a name, an address or the number in the event', async () => {
      expectOk(await run(ada));
      const { number } = (await tickets.findById(ticketId)).unwrap();
      for (const secret of [SECRET_EMAIL, SECRET_NAME, number, 'canary']) expect(JSON.stringify(tickets.outbox)).not.toContain(secret);
    });
  });

  describe('who may (golden rule 9): the members of the owner team; whoever does not see the ticket is told it does not exist', () => {
    it.each<[string, ActorRef]>([
      ['an AGENT of the owner team', ada],
      ['a SUPERVISOR in the owner team', agent(GRACE, 'SUPERVISOR', [TEAM])],
      ['a PRODUCT_ADMIN in the owner team', agent(GRACE, 'PRODUCT_ADMIN', [TEAM])],
    ])('lets %s discard it', async (_, actor) => {
      expectOk(await run(actor));
    });

    it.each<[string, ActorRef]>([
      ['a SUPERVISOR outside the owner team: they see it, and it is not theirs', agent(GRACE, 'SUPERVISOR', [])],
      ['a PRODUCT_ADMIN outside the owner team', agent(GRACE, 'PRODUCT_ADMIN', [])],
      ['the customer who owns it: they know it exists', customer()],
    ])('refuses %s', async (_, actor) => {
      expectErr(await run(actor), TicketDiscardNotAllowedError);
      await unchanged();
    });

    it.each<[string, ActorRef]>([
      ['another contact', customer(JOHN)],
      ['an AGENT of a specialist team', agent(GRACE, 'AGENT', [SPECIALISTS])],
      ['a platform admin without a membership', agent(GRACE, null, [], { tenantAdmin: true })],
      ['an AGENT of another product', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
      ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:create', 'tickets:read'] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('tells %s that the ticket does not exist', async (_, actor) => {
      expectErr(await run(actor), TicketNotFoundError);
      await unchanged();
    });

    it('tells an agent in no team that a ticket in triage does not exist (any agent with a team discards it: triage-work.spec.ts, ADR-0051)', async () => {
      const inTriage = await store({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expectErr(await run(agent(GRACE, 'SUPERVISOR', []), 'SPAM', inTriage), TicketNotFoundError);
    });

    it.each([['an unknown ticket', '00000000-0000-7000-8000-0000000000ff'], ['an id that is not a UUID', 'IBU-1042']])('does not find %s', async (_, id) => {
      expectErr(await run(ada, 'SPAM', id), TicketNotFoundError);
    });

    it('asks who before asking about the reason: a stranger with a bad one still learns nothing', async () => {
      expectErr(await run(agent(GRACE, 'AGENT', [SPECIALISTS]), 'nonsense'), TicketNotFoundError);
      expectErr(await run(agent(GRACE, 'SUPERVISOR', []), 'nonsense'), TicketDiscardNotAllowedError);
    });
  });

  describe('what the ticket must be (ADR-0024)', () => {
    it.each([['spam'], ['OTHER'], [''], ['SPAM '], ['MOVED']])('refuses the reason %j: it is one of three, as written (MOVED is a move\'s alone, ADR-0095 §3)', async (reason) => {
      expect(expectErr(await run(ada, reason), InvalidTicketDataError).field).toBe('reason');
      await unchanged();
    });

    it.each(['OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] as const)('refuses a ticket in a status of category %s: somebody worked on it', async (statusCategory) => {
      ticketId = await store({ state: { type: 'PRODUCT', statusId: STATUS, statusCategory, workflowVersion: 3 } });
      expect(expectErr(await run(ada), TicketNotDiscardableError).reason).toBe('NOT_NEW');
      expect(tickets.outbox).toEqual([]);
    });

    it('refuses a ticket that an agent answered in public, in any delivery state: it is not spam', async () => {
      expectOk(await messages.save(Message.fromSnapshot({ id: ids.next(), version: 0, ticketId, visibility: 'PUBLIC', author: { type: 'AGENT', id: ADA }, body: 'We are on it', createdAt: clock.now(), reply: null, attachmentIds: [] })));
      expect(expectErr(await run(ada), TicketNotDiscardableError).reason).toBe('HAS_PUBLIC_REPLY');
      await unchanged();
    });

    it('is not stopped by what the customer wrote or by an internal note: neither is an answer', async () => {
      const contexts = new DefaultDomainContextFactory(clock, ids);
      expectOk(await messages.save(expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: 'hello?' }, contexts.create({ actor: customer() })))));
      expectOk(await messages.save(expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'looks like spam' }, contexts.create({ actor: ada })))));
      expectOk(await run(ada));
    });

    it('refuses a ticket that is already discarded', async () => {
      expectOk(await run(ada));
      expect(expectErr(await run(ada), TicketNotDiscardableError).reason).toBe('ALREADY_DISCARDED');
    });

    it('hands a concurrent modification back, writing no event', async () => {
      vi.spyOn(tickets, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Ticket', ticketId)));
      expectErr(await run(ada), ConcurrencyError);
      expect(tickets.outbox).toEqual([]);
    });
  });

  it('pauses the SLA clocks of the ticket it discards, keeping the time they counted (ADR-0059 §4)', async () => {
    const terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn());
    await startClocksOf(tickets, ticketId, new DefaultDomainContextFactory(clock, ids).create({ actor: ada }));
    clock.advance({ minutes: 30 });
    const withSla = new DiscardTicket(tickets, messages, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, ids), slaKeeper(terms));
    expectOk(await withSla.execute({ actor: ada, ticketId, reason: 'SPAM' }));
    expect((await tickets.findById(ticketId)).unwrap().slaClocks).toMatchObject({ firstResponse: { state: 'PAUSED', elapsedMinutes: 30, dueAt: null }, resolution: { state: 'PAUSED', elapsedMinutes: 30 } });
  });
});
