import { ticketingEventSchemas } from '@tasuke/contracts';
import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { NO_SLA_DUE } from '../../../domain/ticket-sla.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { BusinessCalendar } from '../../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { ContactTicketListCriteria, TicketListCriteria, TicketVisibilityScope } from '../../../application/ports/ticket-list.reader.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { contactTicketListFilter, CUSTOMER_TICKET_LIST_PROJECTION, MongoTicketListReader, TICKET_LIST_PROJECTION, TICKET_LIST_SORT, TICKET_LIST_SORTS, ticketCountFilter, ticketListFilter } from '../mongo-ticket-list.reader.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { ticketListColumnOrderContract } from './ticket-list-column-order.contract.js';
import { ADA, CONTACT, PRODUCT_A, PRODUCT_B, STATUS_NEW, STATUS_OPEN, TEAM_1, TEAM_2, TEAM_3, ticketListReaderContract } from './ticket-list.reader.contract.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

const SECRET_EMAIL = 'canary-list@example.test';

describe('MongoTicketListReader', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRepository;
  let reader: MongoTicketListReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new MongoTicketListReader(scoped(tickets));
  });
  afterEach(() => {
    vi.restoreAllMocks(); // a failing assertion must not leave the spy installed for the next test
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([tickets.deleteMany({}), outbox.deleteMany({})]);
  };

  /** The customer whose tickets the plan tests look for: a few among many. */
  const PLAN_CONTACT = '00000000-0000-7000-8000-0000000000c9';
  /** The company of a few snapshots among many (the history of a company is a few among 120). */
  const PLAN_COMPANY = '00000000-0000-7000-8000-0000000000d1';
  /** The bulletin of a few tickets among many (ADR-0173 §5). */
  const PLAN_BULLETIN = '00000000-0000-7000-8000-00000000b001';
  const PLAN_CONTACT_TICKETS = 5; // in product A; the same customer has 2 more in product B
  const PLAN_BASE = new Date('2026-06-01T12:00:00.000Z').getTime();
  /** ADR-0064 §5: two statuses per category, so a column of the board is a quarter of a product's tickets and only an index that names the status reads little. */
  const PLAN_STATUS_NEW_2 = '00000000-0000-7000-8000-0000000000c3';
  const PLAN_STATUS_OPEN_2 = '00000000-0000-7000-8000-0000000000c4';
  const PLAN_STATUSES = [STATUS_NEW, STATUS_OPEN, PLAN_STATUS_NEW_2, PLAN_STATUS_OPEN_2] as const;

  /**
   * The data the plan tests choose with. On an EMPTY collection every candidate index costs the same and the planner's pick says nothing, so a test that
   * asserts the plan there would pass for a bad index too. Here the customer's tickets are a few among a hundred and more of other customers, teams and
   * products, so the only plan that reads little is the one that starts from the two equalities of the customer's query, and the stats say how little.
   */
  const seedForPlans = async (): Promise<void> => {
    await reset();
    const ids = new FakeIdGenerator();
    const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const template = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT_A,
          ownerTeamId: TEAM_1,
          statusId: STATUS_NEW,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    expectOk(await repository.save(template));
    const base = (await tickets.collection.findOne({})) as Record<string, unknown>;
    await tickets.collection.deleteMany({});
    const teams = [TEAM_1, TEAM_2, TEAM_3];
    const docs: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 120; i += 1) {
      const own = i < PLAN_CONTACT_TICKETS * 6 && i % 6 === 0; // 5 of the customer's, among the OLDEST of product A: a plan that walks the product newest first has to read nearly all of them
      const productB = !own && i % 5 === 0;
      const at = new Date(PLAN_BASE + i * 60_000);
      docs.push({
        ...base,
        _id: toBinary(ids.next()),
        number: `IBU-${1000 + i}`,
        productId: toBinary(productB ? PRODUCT_B : PRODUCT_A),
        ownerTeamId: toBinary(teams[i % 3] as string),
        assigneeId: i % 4 === 0 ? toBinary(ADA) : null,
        statusCategory: i % 2 === 0 ? 'NEW' : 'OPEN',
        statusId: toBinary(PLAN_STATUSES[i % 4] as string), // NEW for the even ones, OPEN for the odd ones, as the category says
        contactId: toBinary(own ? PLAN_CONTACT : ids.next()),
        ...(i % 10 === 3 ? { contact: { ...(base['contact'] as object), companyId: toBinary(PLAN_COMPANY) } } : {}),
        ...(i % 15 === 4 ? { bulletinId: toBinary(PLAN_BULLETIN) } : {}),
        createdAt: at,
        lastMessageAt: at,
        // ADR-0058 §4: one ticket in eight has a running clock, due an hour and a half after it opened; the plans of «Vencidos» run at PLAN_NOW.
        ...(i % 8 === 0 ? { slaDueKey: new Date(at.getTime() + 90 * 60_000), slaBreachAt: new Date(at.getTime() + 90 * 60_000) } : {}),
      });
    }
    for (let i = 0; i < 2; i += 1) docs.push({ ...base, _id: toBinary(ids.next()), number: `IBU-${2000 + i}`, productId: toBinary(PRODUCT_B), contactId: toBinary(PLAN_CONTACT), createdAt: new Date(PLAN_BASE + i * 60_000), lastMessageAt: new Date(PLAN_BASE + i * 60_000) });
    await tickets.collection.insertMany(docs);
  };

  const world = () =>
    Promise.resolve({
      reader,
      tickets: repository,
      reset,
      setCompanyTagIds: async (ticketId: string, tagIds: readonly string[]) => {
        await tickets.collection.updateOne({ _id: toBinary(ticketId) }, { $set: { companyTagIds: tagIds.map(toBinary) } });
      },
    });
  ticketListReaderContract(world);
  ticketListColumnOrderContract(world);

  describe('what it asks the store', () => {
    it('does not read the address of the requester: the projection leaves it out, and the rows have none', async () => {
      await reset();
      const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      expectOk(
        await repository.save(
          expectOk(
            Ticket.open(
              {
                number: expectOk(TicketNumber.of('IBU', 1)),
                productId: PRODUCT_A,
                ownerTeamId: TEAM_1,
                statusId: STATUS_NEW,
                workflowVersion: 1,
                source: 'API',
                contactId: CONTACT,
                contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: null },
                firstMessageId: ctx.nextId(),
                firstMessageBody: 'My invoice is wrong',
              },
              ctx,
            ),
          ),
        ),
      );
      const asked = vi.spyOn(tickets.collection, 'find');
      const rows = await reader.page({ scope: { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A], teamIds: [] }, limit: 5 });
      expect(rows).toHaveLength(1);
      expect(asked.mock.calls[0]?.[1]).toMatchObject({ projection: TICKET_LIST_PROJECTION });
      expect(JSON.stringify(TICKET_LIST_PROJECTION)).toContain('contact.pii.email');
      expect(JSON.stringify(await tickets.collection.find({}, { projection: TICKET_LIST_PROJECTION }).toArray())).not.toContain(SECRET_EMAIL);
      expect(JSON.stringify(rows)).not.toContain(SECRET_EMAIL);
    });

    it('answers no query at all when nothing can match: an empty scope, or a filter that is not an id', () => {
      const scope: TicketVisibilityScope = { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A], teamIds: [TEAM_1] };
      expect(ticketListFilter({ scope: { wholeProductIds: [], memberProductIds: [], teamIds: [] }, limit: 5 })).toBeUndefined();
      expect(ticketListFilter({ scope: { wholeProductIds: [], memberProductIds: [PRODUCT_A], teamIds: [] }, limit: 5 })).toBeUndefined(); // a role, but no team and no supervision: nothing is theirs
      for (const bad of [{ productId: 'ibu' }, { ownerTeamIds: ['help-desk'] }, { assignees: [{ agentId: 'ada' }] }, { after: { createdAt: new Date(0), id: 'not-a-uuid' } }]) expect(ticketListFilter({ scope, limit: 5, ...bad })).toBeUndefined();
    });

    // The rows of a page are the documents the query returns, and `rowOf` needs a product, an owner team and a status with its category. A
    // document that has `state: PRODUCT` and lacks one of them (storage we did not write) must not fail the whole page: the query does not select it.
    it.each([
      ['no status', { statusId: null }],
      ['no status category', { statusCategory: null }],
      ['no owner team', { ownerTeamId: null }],
      ['no product', { productId: null }],
    ])('lists the other tickets when one document is a product ticket with %s, instead of failing the page', async (_, damage) => {
      await reset();
      const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const open = async (sequence: number): Promise<string> => {
        const ticket = expectOk(
          Ticket.open(
            {
              number: expectOk(TicketNumber.of('IBU', sequence)),
              productId: PRODUCT_A,
              ownerTeamId: TEAM_1,
              statusId: STATUS_NEW,
              workflowVersion: 1,
              source: 'API',
              contactId: CONTACT,
              contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: null },
              firstMessageId: ctx.nextId(),
              firstMessageBody: 'My invoice is wrong',
            },
            ctx,
          ),
        );
        expectOk(await repository.save(ticket));
        return ticket.id;
      };
      const [good, damaged] = [await open(1), await open(2)];
      await tickets.collection.updateOne({ _id: toBinary(damaged) }, { $set: damage });
      const rows = await reader.page({ scope: { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A], teamIds: [] }, limit: 5 });
      expect(rows.map((r) => r.id)).toEqual([good]);
    });

    // ADR-0064 §5: the row's version is a number or null, never absent. A document written before the field existed has no `workflowVersion`
    // (the contract cannot seed one: its tickets always carry it), and a ticket in triage is never listed; either way the board reads null.
    it.each([
      ['has no workflow version (written before the field)', { $unset: { workflowVersion: '' } }],
      ['has a null workflow version', { $set: { workflowVersion: null } }],
    ])('lists a product ticket that %s with a null version, never an undefined one', async (_, damage) => {
      await reset();
      const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const ticket = expectOk(
        Ticket.open(
          {
            number: expectOk(TicketNumber.of('IBU', 1)),
            productId: PRODUCT_A,
            ownerTeamId: TEAM_1,
            statusId: STATUS_NEW,
            workflowVersion: 1,
            source: 'API',
            contactId: CONTACT,
            contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: null },
            firstMessageId: ctx.nextId(),
            firstMessageBody: 'My invoice is wrong',
          },
          ctx,
        ),
      );
      expectOk(await repository.save(ticket));
      await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, damage);
      const rows = await reader.page({ scope: { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A], teamIds: [] }, limit: 5 });
      expect(rows.map((r) => r.id)).toEqual([ticket.id]);
      expect(rows[0]?.workflowVersion).toBeNull();
    });

    // Review R3-discarded-version: a discarded ticket is in no workflow, so its row never carries a version, even when its document still holds the one it had, and whatever
    // its state field says next to a discard record.
    it.each([
      ['discarded, still holding the version it had', { state: 'DISCARDED' }, true],
      ['carrying a discard record next to a PRODUCT state', { state: 'PRODUCT' }, false],
    ] as const)('lists a ticket %s with a null version', async (_, set, discardedList) => {
      await reset();
      const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const ticket = expectOk(
        Ticket.open(
          {
            number: expectOk(TicketNumber.of('IBU', 1)),
            productId: PRODUCT_A,
            ownerTeamId: TEAM_1,
            statusId: STATUS_NEW,
            workflowVersion: 4,
            source: 'API',
            contactId: CONTACT,
            contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: null },
            firstMessageId: ctx.nextId(),
            firstMessageBody: 'My invoice is wrong',
          },
          ctx,
        ),
      );
      expectOk(await repository.save(ticket));
      const discard = { reason: 'SPAM', discardedAt: new Date(0), previous: { statusId: toBinary(STATUS_NEW), statusCategory: 'NEW', workflowVersion: 4 } };
      await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $set: { ...set, discard, workflowVersion: 4 } });
      const rows = await reader.page({ scope: { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A], teamIds: [] }, discarded: discardedList, limit: 5 });
      expect(rows.map((r) => r.id)).toEqual([ticket.id]);
      expect(rows[0]?.workflowVersion).toBeNull();
    });
  });

  // ADR-0025: the indexes of tickets by team use `ownerTeamId`. The list is a read of the newest tickets of a scope, so every index ends in the
  // sort `(createdAt, _id)` descending: the planner reads in order and stops at the limit instead of sorting what it found.
  describe('indexes: the queries of the list are answered by an index and never by a scan of the collection', () => {
    const everything: TicketVisibilityScope = { wholeProductIds: [PRODUCT_A, PRODUCT_B], memberProductIds: [PRODUCT_A, PRODUCT_B], teamIds: [] };
    const asAgent: TicketVisibilityScope = { wholeProductIds: [], memberProductIds: [PRODUCT_A, PRODUCT_B], teamIds: [TEAM_1, TEAM_2] };
    const mixed: TicketVisibilityScope = { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A, PRODUCT_B], teamIds: [TEAM_3] };
    const after = { createdAt: new Date('2026-06-01T12:30:00.000Z'), id: '00000000-0000-7000-8000-000000000100' };
    const PLAN_NOW = new Date(PLAN_BASE + 120 * 60_000); // the clocks of the first half-hour of tickets breached: a handful among the 122

    const plan = async (criteria: Omit<TicketListCriteria, 'limit'>): Promise<string> => {
      const filter = ticketListFilter({ ...criteria, limit: 25 });
      expect(filter).toBeDefined();
      // What the chokepoint sends: the filter of the page within the tenant (ADR-0030).
      const explained = (await tickets.collection.find({ ...filter, tenantId: toBinary(TEST_TENANT_ID) }, { projection: TICKET_LIST_PROJECTION, sort: TICKET_LIST_SORTS[criteria.sort ?? 'newest'], limit: 26 }).explain('queryPlanner')) as { queryPlanner: { winningPlan: unknown } };
      return JSON.stringify(explained.queryPlanner.winningPlan); // the plan the planner chose, not the ones it turned down
    };

    it.each<[string, Omit<TicketListCriteria, 'limit'>]>([
      ['a supervisor\'s list', { scope: everything }],
      ['an agent\'s list of their teams', { scope: asAgent }],
      ['a scope that is both: supervisor in one product, agent of a team in another', { scope: mixed }],
      ['one product, by category', { scope: everything, productId: PRODUCT_A, statusCategories: ['OPEN'] }],
      ['one product, by category, as an agent', { scope: asAgent, productId: PRODUCT_A, statusCategories: ['NEW'] }],
      ['the personal inbox of an agent', { scope: asAgent, assignees: [{ agentId: ADA }] }],
      ['the queue nobody has taken, of a team', { scope: asAgent, assignees: ['UNASSIGNED'], ownerTeamIds: [TEAM_1] }],
      ['the queue of a team', { scope: everything, ownerTeamIds: [TEAM_1] }],
      ['the second page of a supervisor\'s list', { scope: everything, after }],
      ['the second page of the inbox', { scope: asAgent, assignees: [{ agentId: ADA }], after }],
      ['the second page of a mixed scope', { scope: mixed, after }],
      // A5: every sort is answered by an index too.
      ['oldest first, as a supervisor', { scope: everything, sort: 'oldest' }],
      ['oldest first, as an agent of their teams', { scope: asAgent, sort: 'oldest' }],
      ['the second page of oldest first', { scope: everything, sort: 'oldest', after }],
      ['by priority, as a supervisor', { scope: everything, sort: 'priority' }],
      ['by priority, as an agent of their teams', { scope: asAgent, sort: 'priority' }],
      ['by priority, the personal inbox', { scope: asAgent, sort: 'priority', assignees: [{ agentId: ADA }] }],
      ['by priority, one product', { scope: everything, sort: 'priority', productId: PRODUCT_A }],
      ['the second page by priority', { scope: everything, sort: 'priority', after: { ...after, priorityRank: 1 } }],
      // The inbox of the panel: by priority, the ticket that has waited longest first. Its keyset is on the last activity, so it has indexes of its own, one per scope.
      ['by triage, as a supervisor', { scope: everything, sort: 'triage' }],
      ['by triage, as an agent of their teams', { scope: asAgent, sort: 'triage' }],
      ['by triage, the personal inbox', { scope: asAgent, sort: 'triage', assignees: [{ agentId: ADA }] }],
      ['by triage, one product', { scope: everything, sort: 'triage', productId: PRODUCT_A }],
      ['the second page by triage', { scope: everything, sort: 'triage', after: { ...after, priorityRank: 1, slaDueKey: NO_SLA_DUE } }],
      ['the second page by triage, as an agent of their teams', { scope: asAgent, sort: 'triage', after: { ...after, priorityRank: 2, slaDueKey: new Date(PLAN_BASE) } }],
      // ADR-0058 §4, «Vencidos»: a range on when each ticket breaches, through the partial indexes of its scope.
      ['the breached tickets, as a supervisor', { scope: everything, breachedAsOf: PLAN_NOW }],
      ['the breached tickets, as an agent of their teams', { scope: asAgent, breachedAsOf: PLAN_NOW }],
      ['the breached tickets of one product, by triage', { scope: everything, productId: PRODUCT_A, sort: 'triage', breachedAsOf: PLAN_NOW }],
      ['the breached tickets of the personal inbox, by triage', { scope: asAgent, assignees: [{ agentId: ADA }], sort: 'triage', breachedAsOf: PLAN_NOW }],
      ['the discarded tickets by triage', { scope: everything, discarded: true, sort: 'triage' }],
      ['the filter by priority', { scope: everything, priorities: ['URGENT'] }],
      ['the filter by topic, in one product', { scope: everything, productId: PRODUCT_A, topicIds: ['00000000-0000-7000-8000-0000000000f1'] }],
      ['the filter by a topic and its subtopics, in one product', { scope: everything, productId: PRODUCT_A, topicIds: ['00000000-0000-7000-8000-0000000000f1', '00000000-0000-7000-8000-0000000000f2'] }],
      ['the exact number', { scope: everything, number: 'IBU-7' }],
      // ADR-0091 §4: the tags filter, never order: through the scope's index read in order, or the multikey index of the tags, never a scan.
      ['the filter by a tag of the ticket', { scope: everything, tagIds: ['00000000-0000-7000-8000-0000000000a1'] }],
      ['several tags of the ticket, in one product, by triage', { scope: asAgent, productId: PRODUCT_A, sort: 'triage', tagIds: ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000a2'] }],
      ['the filter by a tag of the company', { scope: asAgent, companyTagIds: ['00000000-0000-7000-8000-0000000000a1'] }],
      ['both kinds of tags, a column of the board', { scope: everything, productId: PRODUCT_A, statusId: STATUS_OPEN, tagIds: ['00000000-0000-7000-8000-0000000000a1'], companyTagIds: ['00000000-0000-7000-8000-0000000000a2'] }],
      // Several values of a filter: an `$in` (or, for nobody with agents, an `$or`) that the same indexes answer.
      ['several priorities', { scope: everything, priorities: ['URGENT', 'HIGH'] }],
      ['several priorities, by priority', { scope: asAgent, sort: 'priority', priorities: ['URGENT', 'HIGH'] }],
      ['several status categories of one product', { scope: everything, productId: PRODUCT_A, statusCategories: ['NEW', 'OPEN'] }],
      ['the queues of several teams', { scope: everything, ownerTeamIds: [TEAM_1, TEAM_2] }],
      ['the inboxes of several agents', { scope: asAgent, assignees: [{ agentId: ADA }, { agentId: '00000000-0000-7000-8000-0000000000e2' }] }],
      ['the personal inbox and the queue nobody has taken', { scope: asAgent, assignees: [{ agentId: ADA }, 'UNASSIGNED'] }],
      ['the personal inbox and the queue nobody has taken, by triage', { scope: asAgent, sort: 'triage', assignees: [{ agentId: ADA }, 'UNASSIGNED'] }],
      ['several values of every filter, second page', { scope: asAgent, ownerTeamIds: [TEAM_1, TEAM_2], statusCategories: ['NEW', 'OPEN'], priorities: ['URGENT', 'HIGH'], assignees: [{ agentId: ADA }, 'UNASSIGNED'], after }],
      // ADR-0118 §10 and ADR-0120 §8: an organization field without a product, across the products of the scope: the scope's index or the multikey index of the values.
      ['an organization field across the products of a supervisor', { scope: everything, customFields: [{ fieldId: '00000000-0000-7000-8000-00000000f0a1', match: 'EQUALS', value: 'gold' }] }],
      ['an organization field across the products of an agent, by triage', { scope: asAgent, sort: 'triage', customFields: [{ fieldId: '00000000-0000-7000-8000-00000000f0a1', match: 'ANY_OF', values: ['gold', 'free'] }] }],
      ['the discarded tickets', { scope: everything, discarded: true }],
      ['the discarded tickets of an agent, by priority', { scope: asAgent, discarded: true, sort: 'priority' }],
    ])('%s', async (_, criteria) => {
      await seedForPlans(); // an empty collection would let any index win: see `seedForPlans`
      const text = await plan(criteria);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
    });

    // ADR-0078 §5: the Zendesk number of an imported ticket is a point read on the partial unique index of `externalId`, per product of the scope, whatever the sort.
    it.each<[string, TicketVisibilityScope]>([
      ['as a supervisor', everything],
      ['as an agent of their teams', asAgent],
    ])('the Zendesk number of an imported ticket, %s: the index of the external key', async (_, scope) => {
      await seedForPlans();
      const text = await plan({ scope, sort: 'triage', imported: { from: 'ZENDESK', externalId: 'zendesk:12345' } });
      expect(text).not.toContain('COLLSCAN');
      expect(text).toContain('tenantId_1_productId_1_source_1_externalId_1');
    });

    // The triage sort reads in order through the index of its scope, with no sort stage and, for one product, the one that leads with the product.
    it.each<[string, Omit<TicketListCriteria, 'limit'>, string]>([
      ['one product', { scope: everything, sort: 'triage', productId: PRODUCT_A }, 'tenantId_1_productId_1_priorityRank_1_slaDueKey_1_lastMessageAt_1__id_1'],
      ['the personal inbox', { scope: asAgent, sort: 'triage', assignees: [{ agentId: ADA }] }, 'tenantId_1_assigneeId_1_priorityRank_1_slaDueKey_1_lastMessageAt_1__id_1'],
      ['a team\'s queue', { scope: asAgent, sort: 'triage', ownerTeamIds: [TEAM_1] }, 'tenantId_1_ownerTeamId_1_priorityRank_1_slaDueKey_1_lastMessageAt_1__id_1'],
    ])('by triage, %s: the index that names it, in order, with no sort stage', async (_, criteria, indexName) => {
      await seedForPlans();
      const text = await plan(criteria);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
      expect(text).toContain(indexName);
    });

    // ADR-0064 §5: a column of the board is one status of one product, in every sort of the table; each sort has an index that names the status, read in order with no sort stage.
    it.each<[string, Omit<TicketListCriteria, 'limit'>, string]>([
      ['newest first', { scope: everything, productId: PRODUCT_A, statusId: STATUS_OPEN }, 'tenantId_1_productId_1_statusId_1_createdAt_-1__id_-1'],
      ['newest first, as an agent of their teams', { scope: asAgent, productId: PRODUCT_A, statusId: STATUS_OPEN }, 'tenantId_1_productId_1_statusId_1_createdAt_-1__id_-1'],
      ['oldest first (the same index read backwards)', { scope: everything, productId: PRODUCT_A, statusId: STATUS_OPEN, sort: 'oldest' }, 'tenantId_1_productId_1_statusId_1_createdAt_-1__id_-1'],
      ['oldest first, as an agent of their teams', { scope: asAgent, productId: PRODUCT_A, statusId: STATUS_OPEN, sort: 'oldest' }, 'tenantId_1_productId_1_statusId_1_createdAt_-1__id_-1'],
      ['by priority', { scope: everything, productId: PRODUCT_A, statusId: STATUS_OPEN, sort: 'priority' }, 'tenantId_1_productId_1_statusId_1_priorityRank_1_createdAt_-1__id_-1'],
      ['by priority, as an agent of their teams', { scope: asAgent, productId: PRODUCT_A, statusId: STATUS_OPEN, sort: 'priority' }, 'tenantId_1_productId_1_statusId_1_priorityRank_1_createdAt_-1__id_-1'],
      ['the second page by priority', { scope: everything, productId: PRODUCT_A, statusId: STATUS_OPEN, sort: 'priority', after: { ...after, priorityRank: 1 } }, 'tenantId_1_productId_1_statusId_1_priorityRank_1_createdAt_-1__id_-1'],
      ['by triage', { scope: everything, productId: PRODUCT_A, statusId: STATUS_OPEN, sort: 'triage' }, 'tenantId_1_productId_1_statusId_1_priorityRank_1_slaDueKey_1_lastMessageAt_1__id_1'],
      ['by triage, as an agent of their teams', { scope: asAgent, productId: PRODUCT_A, statusId: STATUS_OPEN, sort: 'triage' }, 'tenantId_1_productId_1_statusId_1_priorityRank_1_slaDueKey_1_lastMessageAt_1__id_1'],
      ['the second page by triage', { scope: everything, productId: PRODUCT_A, statusId: STATUS_OPEN, sort: 'triage', after: { ...after, priorityRank: 2, slaDueKey: NO_SLA_DUE } }, 'tenantId_1_productId_1_statusId_1_priorityRank_1_slaDueKey_1_lastMessageAt_1__id_1'],
      ['by triage, with the category of the table too', { scope: everything, productId: PRODUCT_A, statusCategories: ['OPEN'], statusId: STATUS_OPEN, sort: 'triage' }, 'tenantId_1_productId_1_statusId_1_priorityRank_1_slaDueKey_1_lastMessageAt_1__id_1'],
    ])('a column of the board %s: the index that names the status, in order, with no sort stage', async (_, criteria, indexName) => {
      await seedForPlans();
      const text = await plan(criteria);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
      expect(text).toContain(indexName);
    });

    // The second page newest first: the keyset is an $or on the instant, which the planner may answer as an OR of two index scans of the column and a sort of what they found (as for
    // the second pages of the other lists). Still the column's index, bounded by the status, never a scan of the collection.
    it('a column of the board, the second page newest first: through the index that names the status, never a scan', async () => {
      await seedForPlans();
      const text = await plan({ scope: everything, productId: PRODUCT_A, statusId: STATUS_OPEN, after });
      expect(text).toContain('tenantId_1_productId_1_statusId_1_createdAt_-1__id_-1');
      expect(text).not.toContain('COLLSCAN');
    });

    // ADR-0064 §5: the count of a column is a capped count of one status of one product, through the index that leads with them, never a scan; a supervisor's or an agent's.
    it.each<[string, TicketVisibilityScope]>([
      ['a supervisor', everything],
      ['an agent of their teams', asAgent],
    ])('counts a column of the board for %s through the index that names the status, never a scan', async (_, scope) => {
      await seedForPlans();
      const filter = ticketCountFilter({ scope, productId: PRODUCT_A }, STATUS_OPEN);
      expect(filter).toBeDefined();
      const explained = (await db.connection.db?.command({ explain: { count: tickets.collection.collectionName, query: { ...filter, tenantId: toBinary(TEST_TENANT_ID) }, limit: 1000 }, verbosity: 'queryPlanner' })) as { queryPlanner: { winningPlan: unknown } };
      const text = JSON.stringify(explained.queryPlanner.winningPlan);
      expect(text).toContain('tenantId_1_productId_1_statusId_1_');
      expect(text).not.toContain('COLLSCAN');
    });

    // The views of the table on the board (ADR-0064 §1): the personal inbox and the queue nobody has taken, by status, in every sort. Whichever index wins, never a scan.
    it.each<[string, Omit<TicketListCriteria, 'limit'>]>(
      (['newest', 'oldest', 'priority', 'triage'] as const).flatMap((sort): Array<[string, Omit<TicketListCriteria, 'limit'>]> => [
        [`the personal inbox, ${sort}`, { scope: asAgent, productId: PRODUCT_A, statusId: STATUS_OPEN, assignees: [{ agentId: ADA }], sort }],
        [`the queue nobody has taken, ${sort}`, { scope: asAgent, productId: PRODUCT_A, statusId: STATUS_OPEN, assignees: ['UNASSIGNED'], sort }],
      ]),
    )('a column of the board in %s: through an index, never a scan of the collection', async (_, criteria) => {
      await seedForPlans();
      const text = await plan(criteria);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
    });

    // ADR-0032 (updated): the history of a company and of a customer. The company has an index of its own that ends in the order of the list, whatever the product; the customer's
    // is the one of "my tickets" (contact and product first).
    it.each<[string, Omit<TicketListCriteria, 'limit'>, string]>([
      ['the history of a company, as a supervisor', { scope: everything, companyId: PLAN_COMPANY }, 'tenantId_1_contact.companyId_1_createdAt_-1__id_-1'],
      ['the history of a company, as an agent of their teams', { scope: asAgent, companyId: PLAN_COMPANY }, 'tenantId_1_contact.companyId_1_createdAt_-1__id_-1'],
      ['the second page of the history of a company', { scope: everything, companyId: PLAN_COMPANY, after }, 'tenantId_1_contact.companyId_1_createdAt_-1__id_-1'],
      ['the history of a company, oldest first (the same index read backwards)', { scope: everything, companyId: PLAN_COMPANY, sort: 'oldest' }, 'tenantId_1_contact.companyId_1_createdAt_-1__id_-1'],
      ['the history of a company, oldest first, as an agent of their teams', { scope: asAgent, companyId: PLAN_COMPANY, sort: 'oldest' }, 'tenantId_1_contact.companyId_1_createdAt_-1__id_-1'],
      ['the history of a customer in one product', { scope: everything, contactId: PLAN_CONTACT, productId: PRODUCT_A }, 'tenantId_1_contactId_1_productId_1_createdAt_-1__id_-1'],
      ['the second page of the history of a customer in one product', { scope: everything, contactId: PLAN_CONTACT, productId: PRODUCT_A, after }, 'tenantId_1_contactId_1_productId_1_createdAt_-1__id_-1'],
      // ADR-0173 §5: the tickets of a bulletin, whatever their product. Its index holds only the linked ones, so it costs the tickets without a bulletin nothing.
      ['the tickets of a bulletin, as a supervisor', { scope: everything, bulletinId: PLAN_BULLETIN }, 'tenantId_1_bulletinId_1_createdAt_-1__id_-1'],
      ['the tickets of a bulletin, as an agent of their teams', { scope: asAgent, bulletinId: PLAN_BULLETIN }, 'tenantId_1_bulletinId_1_createdAt_-1__id_-1'],
      ['the tickets of a bulletin, oldest first', { scope: everything, bulletinId: PLAN_BULLETIN, sort: 'oldest' }, 'tenantId_1_bulletinId_1_createdAt_-1__id_-1'],
    ])('%s: the index that names it, in order, with no sort stage', async (_, criteria, indexName) => {
      await seedForPlans();
      const text = await plan(criteria);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
      expect(text).toContain(indexName);
    });

    // The sort by priority has no index that starts with the company: the planner reads through one of the priority indexes or the company's, and sorts what it found. What matters is that
    // it is never a scan of the collection, and that a company is a few tickets among many, so the documents it reads stay a small multiple of what it returns.
    it.each<[string, Omit<TicketListCriteria, 'limit'>]>([
      ['by priority, as a supervisor', { scope: everything, companyId: PLAN_COMPANY, sort: 'priority' }],
      ['by priority, one product', { scope: everything, companyId: PLAN_COMPANY, sort: 'priority', productId: PRODUCT_A }],
      ['by priority, as an agent of their teams', { scope: asAgent, companyId: PLAN_COMPANY, sort: 'priority' }],
      ['by triage, one product', { scope: everything, companyId: PLAN_COMPANY, sort: 'triage', productId: PRODUCT_A }],
      ['by triage, as a supervisor', { scope: everything, companyId: PLAN_COMPANY, sort: 'triage' }],
    ])('the history of a company %s: through an index, never a scan of the collection', async (_, criteria) => {
      await seedForPlans();
      const text = await plan(criteria);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
    });

    // «Vencidos» reads the breached tickets through the index on when they breach, not the product's tickets one by one.
    it.each<[string, TicketVisibilityScope]>([
      ['a supervisor', everything],
      ['an agent of their teams', asAgent],
    ])('reads only a few more documents than the breached tickets it answers, for %s', async (_, scope) => {
      await seedForPlans();
      const filter = ticketListFilter({ scope, breachedAsOf: PLAN_NOW, limit: 25 });
      const explained = (await tickets.collection.find({ ...filter, tenantId: toBinary(TEST_TENANT_ID) }, { projection: TICKET_LIST_PROJECTION, sort: TICKET_LIST_SORTS.newest, limit: 26 }).explain('executionStats')) as {
        queryPlanner: { winningPlan: unknown };
        executionStats: { totalDocsExamined: number; nReturned: number };
      };
      expect(JSON.stringify(explained.queryPlanner.winningPlan)).toContain('slaBreachAt');
      expect(explained.executionStats.nReturned).toBeGreaterThan(0);
      expect(explained.executionStats.totalDocsExamined).toBeLessThanOrEqual(explained.executionStats.nReturned * 3);
    });

    // B8: a specialist's history is one query: the scope widened with every ticket an escalation took to their teams (a set that may hold tickets of other
    // customers), and the customer. It still starts from an index, never a scan of the collection.
    it.each<[string, Pick<TicketListCriteria, 'contactId' | 'companyId'>]>([
      ['a customer', { contactId: PLAN_CONTACT }],
      ['a company', { companyId: PLAN_COMPANY }],
    ])('answers the history of %s for a specialist, widened with the escalated tickets, through an index', async (_, filter) => {
      await seedForPlans();
      const escalated = (await tickets.collection.find({}, { projection: { _id: 1 }, limit: 60 }).toArray()).map((doc) => fromBinary(doc._id as unknown as mongo.Binary));
      const text = await plan({ scope: { wholeProductIds: [], memberProductIds: [PRODUCT_A, PRODUCT_B], teamIds: [TEAM_3], readableTicketIds: escalated }, ...filter });
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
    });

    it('answers the history of a customer without a product through an index too, never a scan', async () => {
      await seedForPlans();
      const text = await plan({ scope: everything, contactId: PLAN_CONTACT });
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
    });

    it('has the indexes that serve them, each starting with the tenant and ending in the order of the list, and no index by owner team alone (the compound one serves it)', async () => {
      const keys = (await tickets.collection.indexes()).map((i) => JSON.stringify(i.key));
      for (const key of [
        { tenantId: 1, productId: 1, createdAt: -1, _id: -1 },
        { tenantId: 1, ownerTeamId: 1, createdAt: -1, _id: -1 },
        { tenantId: 1, assigneeId: 1, createdAt: -1, _id: -1 },
        { tenantId: 1, productId: 1, statusCategory: 1, createdAt: -1, _id: -1 },
        { tenantId: 1, productId: 1, statusId: 1, createdAt: -1, _id: -1 }, // ADR-0064 §5: a column of the board, newest and oldest first
        { tenantId: 1, productId: 1, statusId: 1, priorityRank: 1, createdAt: -1, _id: -1 }, // by priority
        { tenantId: 1, productId: 1, statusId: 1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 }, // by triage
        { tenantId: 1, productId: 1, priorityRank: 1, createdAt: -1, _id: -1 }, // A5: the sort by priority, and the filter by priority
        { tenantId: 1, ownerTeamId: 1, priorityRank: 1, createdAt: -1, _id: -1 },
        { tenantId: 1, assigneeId: 1, priorityRank: 1, createdAt: -1, _id: -1 },
        { tenantId: 1, productId: 1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 }, // the inbox of the panel: priority, the nearest due, the longest wait
        { tenantId: 1, ownerTeamId: 1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 },
        { tenantId: 1, assigneeId: 1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 },
        { tenantId: 1, assigneeId: 1, slaDueKey: 1, _id: 1 }, // ADR-0074 §1: my tickets nearest due first (the Home's «SLA at risk»)
        { tenantId: 1, productId: 1, slaBreachAt: 1 }, // ADR-0058 §4: «Vencidos»
        { tenantId: 1, ownerTeamId: 1, slaBreachAt: 1 },
        { tenantId: 1, productId: 1, solvedAt: 1 }, // ADR-0128 §4: «solved between»
        { tenantId: 1, ownerTeamId: 1, solvedAt: 1 },
        { tenantId: 1, productId: 1, topicId: 1, createdAt: -1, _id: -1 }, // A5: the filter by topic
        { tenantId: 1, contactId: 1, productId: 1, createdAt: -1, _id: -1 }, // ADR-0035 section 6: "my tickets"
        { tenantId: 1, 'contact.companyId': 1, createdAt: -1, _id: -1 }, // ADR-0032 (updated): the history of a company
        { tenantId: 1, tagIds: 1 }, // ADR-0091 §4: the filter by a tag of the ticket (multikey)
        { tenantId: 1, companyTagIds: 1 }, // and by a tag of its company (the read field)
      ]) expect(keys).toContain(JSON.stringify(key));
      expect(keys).not.toContain(JSON.stringify({ ownerTeamId: 1 }));
    });
  });

  // ADR-0035 section 6: the customer's pages read through an index that starts with the two equalities and ends in the order of the page, so the planner reads the
  // customer's tickets in order and stops at the limit: never a scan and never a sort of what it found.
  // ADR-0135 §6: a ticket stored before it has no `sla.firstResponseSuspended` and counts its first response, so the at-risk filter still lists it.
  it('lists under the at-risk filter a ticket stored before ADR-0135, without the suspension of its first response, whose first-response notice was sent', async () => {
    await reset();
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT_A,
          ownerTeamId: TEAM_1,
          statusId: STATUS_NEW,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'Help',
        },
        ctx,
      ),
    );
    ticket.startSlaClocks({ policyId: null, calendar: BusinessCalendar.defaultIn('UTC').unwrap(), pauseOnHold: false, measureFirstResponse: true, targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } } }, ctx);
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { 'sla.firstResponseSuspended': '' }, $set: { 'sla.noticesSent': ['FIRST_RESPONSE.AT_RISK'] } });
    const scope: TicketVisibilityScope = { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A], teamIds: [] };
    const rows = await reader.page({ scope, limit: 10, slaAtRiskAsOf: new Date(ticket.toSnapshot().createdAt.getTime() + 60 * 60_000) });
    expect(rows.map((row) => row.id)).toEqual([ticket.id]);
  });

  describe('my tickets: the query of the customer is answered by an index, in order, and reads what a customer may see', () => {
    const CONTACT_ID = '00000000-0000-7000-8000-0000000000c9';
    /** The criteria of a page without its size, for either kind of customer (a product's or a group's, ADR-0116 §9). */
    type PageQuery = ContactTicketListCriteria extends infer C ? (C extends unknown ? Omit<C, 'limit'> : never) : never;
    const plan = async (criteria: PageQuery): Promise<{ text: string; examined: number; returned: number }> => {
      const filter = contactTicketListFilter({ ...criteria, limit: 25 });
      expect(filter).toBeDefined();
      const explained = (await tickets.collection.find({ ...filter, tenantId: toBinary(TEST_TENANT_ID) }, { projection: CUSTOMER_TICKET_LIST_PROJECTION, sort: TICKET_LIST_SORT, limit: 26 }).explain('executionStats')) as {
        queryPlanner: { winningPlan: unknown };
        executionStats: { totalDocsExamined: number; nReturned: number };
      };
      return { text: JSON.stringify(explained.queryPlanner.winningPlan), examined: explained.executionStats.totalDocsExamined, returned: explained.executionStats.nReturned };
    };

    it.each<[string, PageQuery]>([
      ['the first page', { contactId: CONTACT_ID, productId: PRODUCT_A }],
      ['the second page', { contactId: CONTACT_ID, productId: PRODUCT_A, after: { createdAt: new Date('2026-06-01T12:30:00.000Z'), id: '00000000-0000-7000-8000-000000000100' } }],
    ])('%s: an index scan, no collection scan and no sort stage, and it reads only the customer\'s tickets', async (_, criteria) => {
      await seedForPlans(); // the customer's tickets are a few among 120 of others: see `seedForPlans`
      const { text, examined, returned } = await plan(criteria);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
      expect(text).toContain('tenantId_1_contactId_1_productId_1_createdAt_-1__id_-1');
      // The plan is not just shaped like an index scan: it is the one that reads little. Only the customer's tickets of this product are read, all of them returned.
      expect([examined, returned]).toEqual([PLAN_CONTACT_TICKETS, PLAN_CONTACT_TICKETS]);
    });

    // ADR-0116 §9: a group's customer reaches several products and the tickets that entered through the group: the contact's own index, in the order of the page.
    it('a group\'s customer: an index scan on the contact in order, no collection scan and no sort stage, reading only the customer\'s tickets', async () => {
      await seedForPlans();
      const { text, examined, returned } = await plan({ contactId: CONTACT_ID, groupId: '00000000-0000-7000-8000-0000000000f1', memberProductIds: [PRODUCT_A, PRODUCT_B] });
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
      expect(text).toContain('tenantId_1_contactId_1_createdAt_-1__id_-1');
      expect([examined, returned]).toEqual([PLAN_CONTACT_TICKETS + 2, PLAN_CONTACT_TICKETS + 2]); // their 5 of product A and 2 of product B
    });

    it('answers no query at all for a contact, a product or a cursor that is not an id', () => {
      const ok = { contactId: CONTACT_ID, productId: PRODUCT_A, limit: 5 };
      expect(contactTicketListFilter(ok)).toBeDefined();
      for (const bad of [{ contactId: 'jane' }, { productId: 'ibu' }, { after: { createdAt: new Date(0), id: 'not-a-uuid' } }]) expect(contactTicketListFilter({ ...ok, ...bad })).toBeUndefined();
    });

    it('does not read the contact snapshot, the working subject or the counters: the projection leaves them out and the rows have none', async () => {
      await reset();
      const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      expectOk(
        await repository.save(
          expectOk(
            Ticket.open(
              {
                number: expectOk(TicketNumber.of('IBU', 1)),
                productId: PRODUCT_A,
                ownerTeamId: TEAM_1,
                statusId: STATUS_NEW,
                workflowVersion: 1,
                source: 'API',
                contactId: CONTACT_ID,
                contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: null },
                firstMessageId: ctx.nextId(),
                firstMessageBody: 'My invoice is wrong',
              },
              ctx,
            ),
          ),
        ),
      );
      const asked = vi.spyOn(tickets.collection, 'find');
      const rows = await reader.pageOfContact({ contactId: CONTACT_ID, productId: PRODUCT_A, limit: 5 });
      expect(rows).toHaveLength(1);
      expect(asked.mock.calls[0]?.[1]).toMatchObject({ projection: CUSTOMER_TICKET_LIST_PROJECTION });
      expect(Object.keys(CUSTOMER_TICKET_LIST_PROJECTION).sort()).toEqual(['aliasLabel', 'createdAt', 'number', 'origin', 'pii.excerpt', 'pii.originalSubject', 'productId', 'solvedAt', 'statusCategory', 'statusId']); // ADR-0043, never `pii.subject`; the status id and the product only for the use case's label rule (ADR-0053 §7); the solved date (ADR-0107 §15); the alias label (ADR-0116 §8)
      expect(JSON.stringify(rows)).not.toMatch(new RegExp(`${SECRET_EMAIL}|Jane|messageCount`)); // the status id is read for the label rule and dropped by ListMyTickets (ADR-0053 §7)
    });

    // ADR-0043: the customer sees a status category, never a status. A ticket written before it, or bent by hand, has no category to show, so it is
    // left out of the list rather than shown with an invented one.
    it('leaves out a ticket whose status category is missing or is not a string, or that has no status id, instead of failing the page', async () => {
      await reset();
      const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      for (const sequence of [1, 2, 3, 4])
        expectOk(
          await repository.save(
            expectOk(
              Ticket.open(
                {
                  number: expectOk(TicketNumber.of('IBU', sequence)),
                  productId: PRODUCT_A,
                  ownerTeamId: TEAM_1,
                  statusId: STATUS_NEW,
                  workflowVersion: 1,
                  source: 'API',
                  contactId: CONTACT_ID,
                  contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: null },
                  firstMessageId: ctx.nextId(),
                  firstMessageBody: `Request ${sequence}`,
                },
                ctx,
              ),
            ),
          ),
        );
      const [kept, missing, notString, noStatus] = await tickets.collection.find({}, { projection: { _id: 1 } }).sort({ createdAt: 1, _id: 1 }).toArray();
      expect([kept, missing, notString, noStatus].every((doc) => doc !== undefined)).toBe(true);
      await tickets.collection.updateOne({ _id: missing!._id }, { $unset: { statusCategory: '' } });
      await tickets.collection.updateOne({ _id: notString!._id }, { $set: { statusCategory: 3 } });
      await tickets.collection.updateOne({ _id: noStatus!._id }, { $unset: { statusId: '' } });

      const rows = await reader.pageOfContact({ contactId: CONTACT_ID, productId: PRODUCT_A, limit: 5 });

      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).toContain('Request 1');
    });
  });
});
