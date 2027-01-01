import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRelationRepository } from '../../../../test/in-memory/in-memory-ticket-relation.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { MAX_RELATED_TICKETS, TICKETS_RELATED, TICKETS_UNRELATED, TicketRelation } from '../../domain/ticket-relation.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { RelationLimitReachedError, TicketNotFoundError, TicketNotRelatableError, TicketRelationNotAllowedError } from '../../domain/ticketing.errors.js';
import { ListRelatedTickets } from '../list-related-tickets.js';
import { RelateTickets } from '../relate-tickets.js';
import type { TicketRelationDeps } from '../relate-tickets.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { UnrelateAllOf } from '../unrelate-all-of.js';
import { UnrelateTickets } from '../unrelate-tickets.js';
import { freezeTicket, FROZEN_AT, officer } from '../../../../test/support/frozen-data.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b3';
const OPEN = '00000000-0000-7000-8000-0000000000c1';
const SOLVED = '00000000-0000-7000-8000-0000000000c2';
const CLOSED = '00000000-0000-7000-8000-0000000000c3';
const OTHER_OPEN = '00000000-0000-7000-8000-0000000000c4';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ff';

const agent = (agentId: string, memberships: ReadonlyArray<readonly [string, ProductRole]>, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: memberships.map(([productId, role]) => ({ productId, role })),
  teamIds,
});
const ada = agent(ADA, [[PRODUCT, 'AGENT']], [TEAM]);
const supervisorOutside = agent(GRACE, [[PRODUCT, 'SUPERVISOR']], []);
const specialist = agent(GRACE, [[PRODUCT, 'AGENT']], [SPECIALISTS]);
const stranger = agent(GRACE, [[OTHER_PRODUCT, 'AGENT']], [OTHER_TEAM]);
const bothDesks = agent(ADA, [[PRODUCT, 'AGENT'], [OTHER_PRODUCT, 'AGENT']], [TEAM, OTHER_TEAM]);
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'owner-team-changed' };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

describe('related tickets (ADR-0076 §1)', () => {
  let tickets: InMemoryTicketRepository;
  let relations: InMemoryTicketRelationRepository;
  let deps: TicketRelationDeps;
  let relate: RelateTickets;
  let unrelate: UnrelateTickets;
  let list: ListRelatedTickets;
  let clock: FakeClock;
  const ids = new FakeIdGenerator();
  let sequence = 1041;

  type Place = 'OPEN' | 'SOLVED' | 'CLOSED' | 'DISCARDED' | 'TRIAGE';
  const store = async (place: Place = 'OPEN', product: 'A' | 'B' = 'A', override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const [productId, ownerTeamId, open] = product === 'A' ? [PRODUCT, TEAM, OPEN] : [OTHER_PRODUCT, OTHER_TEAM, OTHER_OPEN];
    const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId,
          ownerTeamId,
          statusId: open,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
          subject: 'Invoice',
        },
        contexts.create({ actor: customer }),
      ),
    );
    const placed = (statusId: string, statusCategory: StatusCategory): Partial<TicketSnapshot> => ({ state: { type: 'PRODUCT', statusId, statusCategory, workflowVersion: 1 } });
    const states: Record<Place, Partial<TicketSnapshot>> = {
      OPEN: {},
      SOLVED: placed(SOLVED, StatusCategory.SOLVED),
      CLOSED: placed(CLOSED, StatusCategory.CLOSED),
      DISCARDED: { state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-10-20T00:00:00.000Z'), previous: { statusId: OPEN, statusCategory: StatusCategory.OPEN, workflowVersion: 1 } } },
      TRIAGE: { state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null },
    };
    const state = states[place];
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...state, ...override, version: 0 })));
    tickets.outbox.length = 0;
    return opened.id;
  };

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    relations = new InMemoryTicketRelationRepository();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, OPEN, StatusCategory.OPEN);
    statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    statuses.set(PRODUCT, CLOSED, StatusCategory.CLOSED);
    statuses.set(OTHER_PRODUCT, OTHER_OPEN, StatusCategory.OPEN);
    clock = new FakeClock(new Date('2026-10-21T12:00:00.000Z'));
    deps = { tickets, relations, statuses, access: new TicketAccessPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, ids) };
    relate = new RelateTickets(deps);
    unrelate = new UnrelateTickets(deps);
    list = new ListRelatedTickets(deps);
  });

  describe('RelateTickets', () => {
    it('relates two tickets of the help desk with one event of ids, whichever spelling of the id the caller typed', async () => {
      const [a, b] = [await store(), await store()];
      expect(expectOk(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: b.toUpperCase() }))).toEqual({ ticketId: a, relatedTicketId: b, related: true });
      expect(await relations.exists(b, a)).toBe(true);
      expect(relations.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([[TICKETS_RELATED, { ticketId: a, relatedTicketId: b, productId: PRODUCT }, { type: 'AGENT', id: ADA }]]);
    });

    it('is idempotent: relating a related pair again, from either side, answers related false and records nothing', async () => {
      const [a, b] = [await store(), await store()];
      expectOk(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: b }));
      expect(expectOk(await relate.execute({ actor: ada, ticketId: b, relatedTicketId: a }))).toEqual({ ticketId: b, relatedTicketId: a, related: false });
      expect(relations.outbox).toHaveLength(1);
    });

    it('relates a SOLVED ticket: nothing is sent to it for being related', async () => {
      const [a, solved] = [await store(), await store('SOLVED')];
      expect(expectOk(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: solved })).related).toBe(true);
      expect(tickets.outbox).toEqual([]);
    });

    it('refuses a frozen ticket, from either side (ADR-0191 §5)', async () => {
      const [a, frozen] = [await store(), await store()];
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...(await tickets.findById(frozen)).unwrap().toSnapshot(), frozenAt: new Date(0) })));
      for (const [ticketId, relatedTicketId] of [[a, frozen], [frozen, a]] as const) expect(expectErr(await relate.execute({ actor: ada, ticketId, relatedTicketId }), TicketNotRelatableError).reason).toBe('FROZEN');
      expect(relations.all()).toEqual([]);
    });

    it.each([
      ['a ticket with itself', 'SAME_TICKET'],
      ['a CLOSED ticket', 'CLOSED'],
      ['a discarded ticket', 'DISCARDED'],
    ] as const)('refuses to relate %s (409 %s) and writes nothing', async (_, reason) => {
      const a = await store();
      const other = reason === 'SAME_TICKET' ? a : await store(reason);
      expect(expectErr(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: other }), TicketNotRelatableError).reason).toBe(reason);
      expect(expectErr(await relate.execute({ actor: ada, ticketId: other, relatedTicketId: a }), TicketNotRelatableError).reason).toBe(reason);
      expect(relations.all()).toEqual([]);
    });

    it('refuses tickets of two products, even to an agent of both help desks', async () => {
      const [a, foreign] = [await store(), await store('OPEN', 'B')];
      expect(expectErr(await relate.execute({ actor: bothDesks, ticketId: a, relatedTicketId: foreign }), TicketNotRelatableError).reason).toBe('OTHER_PRODUCT');
      expect(relations.all()).toEqual([]);
    });

    it('refuses a ticket in triage as one nobody of the help desk sees', async () => {
      const [a, triage] = [await store(), await store('TRIAGE')];
      expectErr(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: triage }), TicketNotFoundError);
    });

    it.each([
      ['an unknown ticket', UNKNOWN],
      ['a value that is not an id', 'IBU-1042'],
    ])('answers not found for %s, on either side', async (_, missing) => {
      const a = await store();
      expectErr(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: missing }), TicketNotFoundError);
      expectErr(await relate.execute({ actor: ada, ticketId: missing, relatedTicketId: a }), TicketNotFoundError);
    });

    it.each([
      ['a SUPERVISOR outside the help desk', supervisorOutside],
      ['a specialist of an escalation team', specialist],
    ])('refuses %s, who sees both tickets (403)', async (_, actor) => {
      const [a, b] = [await store(), await store()];
      expectErr(await relate.execute({ actor, ticketId: a, relatedTicketId: b }), TicketRelationNotAllowedError);
      expect(relations.all()).toEqual([]);
    });

    it('tells an agent of another product that the tickets do not exist (404 before 403)', async () => {
      const [a, b] = [await store(), await store()];
      expectErr(await relate.execute({ actor: stranger, ticketId: a, relatedTicketId: b }), TicketNotFoundError);
    });

    it('asks the help desk rule of the OTHER ticket too', async () => {
      const [a, foreign] = [await store(), await store('OPEN', 'B')];
      const onlyB = agent(GRACE, [[PRODUCT, 'AGENT'], [OTHER_PRODUCT, 'AGENT']], [OTHER_TEAM]);
      expectErr(await relate.execute({ actor: onlyB, ticketId: foreign, relatedTicketId: a }), TicketRelationNotAllowedError);
    });

    it(`refuses the relation that would give either ticket more than ${MAX_RELATED_TICKETS} related tickets`, async () => {
      const [full, a, b] = [await store(), await store(), await store()];
      const ctx = deps.contexts.create({ actor: ada });
      for (let n = 0; n < MAX_RELATED_TICKETS; n += 1) expectOk(await relations.add(expectOk(TicketRelation.relate({ ticketId: full, relatedTicketId: ids.next(), productId: PRODUCT }, ctx))));
      const before = relations.outbox.length;
      expectErr(await relate.execute({ actor: ada, ticketId: full, relatedTicketId: a }), RelationLimitReachedError);
      expectErr(await relate.execute({ actor: ada, ticketId: b, relatedTicketId: full }), RelationLimitReachedError);
      expect(relations.outbox).toHaveLength(before);
      // two tickets under the cap still relate
      expect(expectOk(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: b })).related).toBe(true);
    });

    it(`answers a pair related already as idempotent even when one ticket is at ${MAX_RELATED_TICKETS} related tickets: no cap error, no event`, async () => {
      const [a, b] = [await store(), await store()];
      expectOk(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: b }));
      const ctx = deps.contexts.create({ actor: ada });
      for (let n = 1; n < MAX_RELATED_TICKETS; n += 1) expectOk(await relations.add(expectOk(TicketRelation.relate({ ticketId: a, relatedTicketId: ids.next(), productId: PRODUCT }, ctx))));
      expect(await relations.countOf(a)).toBe(MAX_RELATED_TICKETS);
      const before = relations.outbox.length;
      expect(expectOk(await relate.execute({ actor: ada, ticketId: b, relatedTicketId: a }))).toEqual({ ticketId: b, relatedTicketId: a, related: false });
      expect(relations.outbox).toHaveLength(before);
    });

    it('answers success without an event when a concurrent relate of the same pair won', async () => {
      const [a, b] = [await store(), await store()];
      const racing = new RelateTickets({
        ...deps,
        relations: Object.assign(Object.create(relations) as InMemoryTicketRelationRepository, {
          add: async (relation: TicketRelation) => {
            const ctx = deps.contexts.create({ actor: ada });
            expectOk(await relations.add(expectOk(TicketRelation.relate({ ticketId: b, relatedTicketId: a, productId: PRODUCT }, ctx))));
            return Err(new ConcurrencyError('TicketRelation', relation.id));
          },
        }),
      });
      expect(expectOk(await racing.execute({ actor: ada, ticketId: a, relatedTicketId: b })).related).toBe(false);
      expect(relations.outbox).toHaveLength(1);
    });
  });

  describe('UnrelateTickets', () => {
    it('unrelates a pair from either side with one event of ids; unrelating it again answers unrelated false', async () => {
      const [a, b] = [await store(), await store()];
      expectOk(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: b }));
      expect(expectOk(await unrelate.execute({ actor: ada, ticketId: b, relatedTicketId: a }))).toEqual({ ticketId: b, relatedTicketId: a, unrelated: true });
      expect(await relations.exists(a, b)).toBe(false);
      expect(expectOk(await unrelate.execute({ actor: ada, ticketId: a, relatedTicketId: b }))).toEqual({ ticketId: a, relatedTicketId: b, unrelated: false });
      expect(relations.outbox.map((e) => [e.type, e.payload])).toEqual([
        [TICKETS_RELATED, { ticketId: a, relatedTicketId: b, productId: PRODUCT }],
        [TICKETS_UNRELATED, { ticketId: b, relatedTicketId: a, productId: PRODUCT }],
      ]);
    });

    it('unrelates a ticket that was closed after it was related: relations are kept when a ticket closes, and can still be undone', async () => {
      const [a, closed] = [await store(), await store()];
      expectOk(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: closed }));
      const snapshot = (await tickets.findById(closed)).unwrap().toSnapshot();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...snapshot, state: { type: 'PRODUCT', statusId: CLOSED, statusCategory: StatusCategory.CLOSED, workflowVersion: 1 } })));
      expect(expectOk(await unrelate.execute({ actor: ada, ticketId: a, relatedTicketId: closed })).unrelated).toBe(true);
    });

    it('unrelates a ticket that can no longer be loaded, asking only the ticket of the path, with the event of the stored pair', async () => {
      const [a, gone] = [await store(), await store()];
      expectOk(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: gone }));
      relations.outbox.length = 0;
      const withoutGone = new UnrelateTickets({
        ...deps,
        tickets: Object.assign(Object.create(tickets) as InMemoryTicketRepository, {
          findById: async (id: string) => (id.toLowerCase() === gone ? None : tickets.findById(id)),
        }),
      });
      expectErr(await withoutGone.execute({ actor: specialist, ticketId: a, relatedTicketId: gone }), TicketRelationNotAllowedError);
      expect(expectOk(await withoutGone.execute({ actor: ada, ticketId: a, relatedTicketId: gone.toUpperCase() }))).toEqual({ ticketId: a, relatedTicketId: gone, unrelated: true });
      expect(await relations.exists(a, gone)).toBe(false);
      expect(relations.outbox.map((e) => [e.type, e.payload])).toEqual([[TICKETS_UNRELATED, { ticketId: a, relatedTicketId: gone, productId: PRODUCT }]]);
      // with no relation left, a ticket that cannot be loaded is not found, as before
      expectErr(await withoutGone.execute({ actor: ada, ticketId: a, relatedTicketId: gone }), TicketNotFoundError);
      expectErr(await withoutGone.execute({ actor: ada, ticketId: a, relatedTicketId: UNKNOWN }), TicketNotFoundError);
    });

    it('applies the same 404 and 403 as relating', async () => {
      const [a, b] = [await store(), await store()];
      expectOk(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: b }));
      expectErr(await unrelate.execute({ actor: supervisorOutside, ticketId: a, relatedTicketId: b }), TicketRelationNotAllowedError);
      expectErr(await unrelate.execute({ actor: stranger, ticketId: a, relatedTicketId: b }), TicketNotFoundError);
      expectErr(await unrelate.execute({ actor: ada, ticketId: a, relatedTicketId: 'IBU-1042' }), TicketNotFoundError);
      expect(await relations.exists(a, b)).toBe(true);
    });
  });

  describe('ListRelatedTickets', () => {
    it('lists the related tickets newest relation first, with a CLOSED or discarded one still there, and only direct relations', async () => {
      const [main, first, discarded, beyond] = [await store(), await store(), await store(), await store()];
      expectOk(await relate.execute({ actor: ada, ticketId: main, relatedTicketId: first }));
      clock.advance({ minutes: 1 });
      expectOk(await relate.execute({ actor: ada, ticketId: discarded, relatedTicketId: main }));
      expectOk(await relate.execute({ actor: ada, ticketId: first, relatedTicketId: beyond }));
      const snapshot = (await tickets.findById(discarded)).unwrap().toSnapshot();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...snapshot, state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-10-21T12:05:00.000Z'), previous: { statusId: OPEN, statusCategory: StatusCategory.OPEN, workflowVersion: 1 } } })));

      const items = expectOk(await list.execute({ actor: ada, ticketId: main }));
      expect(items.map((item) => item.id)).toEqual([discarded, first]);
      expect(items[0]).toEqual({
        id: discarded,
        number: snapshot.number,
        subject: 'Invoice',
        statusId: OPEN,
        statusCategory: StatusCategory.OPEN,
        assigneeId: null,
        discard: { reason: 'SPAM', discardedAt: new Date('2026-10-21T12:05:00.000Z') },
        relatedAt: new Date('2026-10-21T12:01:00.000Z'),
      });
      expect(JSON.stringify(items)).not.toContain('jane@acme.example.com');
    });

    // ADR-0191 §5
    it('says of a related ticket whose data are frozen that they are, and its subject to the privacy officer alone', async () => {
      const [main, frozen, whole] = [await store(), await store(), await store()];
      for (const relatedTicketId of [frozen, whole]) expectOk(await relate.execute({ actor: ada, ticketId: main, relatedTicketId }));
      await freezeTicket(tickets, frozen);
      const rowFor = async (actor: ActorRef, id: string) => expectOk(await list.execute({ actor, ticketId: main })).find((item) => item.id === id);
      expect(await rowFor(ada, frozen)).toMatchObject({ subject: null, frozenAt: FROZEN_AT, contentWithheld: true, statusId: OPEN });
      const read = await rowFor(officer(ada), frozen);
      expect(read).toMatchObject({ subject: 'Invoice', frozenAt: FROZEN_AT });
      expect(read).not.toHaveProperty('contentWithheld');
      expect(await rowFor(ada, whole)).not.toHaveProperty('frozenAt');
    });

    it('reads the related tickets in one batch, never one ticket per relation', async () => {
      const [main, first, second] = [await store(), await store(), await store()];
      expectOk(await relate.execute({ actor: ada, ticketId: main, relatedTicketId: first }));
      expectOk(await relate.execute({ actor: ada, ticketId: main, relatedTicketId: second }));
      const calls = { findById: 0, findByIds: 0 };
      const counted = new ListRelatedTickets({
        ...deps,
        tickets: Object.assign(Object.create(tickets) as InMemoryTicketRepository, {
          findById: async (id: string) => ((calls.findById += 1), tickets.findById(id)),
          findByIds: async (wanted: readonly string[]) => ((calls.findByIds += 1), tickets.findByIds(wanted)),
        }),
      });
      expect(expectOk(await counted.execute({ actor: ada, ticketId: main })).map((item) => item.id).sort()).toEqual([first, second].sort());
      expect(calls).toEqual({ findById: 1, findByIds: 1 }); // the ticket of the path, then its related tickets at once
    });

    it('is for the owner help desk only: 403 to a specialist or a SUPERVISOR outside it, 404 to whoever does not see the ticket', async () => {
      const a = await store();
      expectErr(await list.execute({ actor: specialist, ticketId: a }), TicketRelationNotAllowedError);
      expectErr(await list.execute({ actor: supervisorOutside, ticketId: a }), TicketRelationNotAllowedError);
      expectErr(await list.execute({ actor: stranger, ticketId: a }), TicketNotFoundError);
      expectErr(await list.execute({ actor: ada, ticketId: 'IBU-1042' }), TicketNotFoundError);
    });
  });

  describe('UnrelateAllOf (the owner help desk of a ticket changed: not wired yet)', () => {
    it('removes every relation of the ticket as the system, one unrelate event each, and leaves the others', async () => {
      const [moved, a, b, c] = [await store(), await store(), await store(), await store()];
      expectOk(await relate.execute({ actor: ada, ticketId: moved, relatedTicketId: a }));
      expectOk(await relate.execute({ actor: ada, ticketId: b, relatedTicketId: moved }));
      expectOk(await relate.execute({ actor: ada, ticketId: a, relatedTicketId: c }));
      relations.outbox.length = 0;

      expect(expectOk(await new UnrelateAllOf(deps).execute({ actor: system, ticketId: moved }))).toEqual({ unrelated: 2 });
      expect(await relations.countOf(moved)).toBe(0);
      expect(await relations.exists(a, c)).toBe(true);
      expect(relations.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual(
        expect.arrayContaining([
          [TICKETS_UNRELATED, { ticketId: moved, relatedTicketId: a, productId: PRODUCT }, { type: 'SYSTEM', id: 'owner-team-changed' }],
          [TICKETS_UNRELATED, { ticketId: moved, relatedTicketId: b, productId: PRODUCT }, { type: 'SYSTEM', id: 'owner-team-changed' }],
        ]),
      );
      expect(expectOk(await new UnrelateAllOf(deps).execute({ actor: system, ticketId: moved }))).toEqual({ unrelated: 0 });
    });
  });
});
