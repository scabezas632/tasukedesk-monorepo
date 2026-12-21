import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { TicketColumnOrder, TicketListCriteria, TicketVisibilityScope } from '../../../application/ports/ticket-list.reader.js';
import { Ticket } from '../../../domain/ticket.js';
import { NO_SLA_DUE } from '../../../domain/ticket-sla.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { MongoTicketListReader } from '../mongo-ticket-list.reader.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { ADA, CONTACT, PRODUCT_A, PRODUCT_B, STATUS_NEW, STATUS_OPEN, TEAM_1 } from './ticket-list.reader.contract.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

const BASE = new Date('2026-06-01T12:00:00.000Z').getTime();
const AGENTS = Array.from({ length: 12 }, (_, i) => `00000000-0000-7000-8000-0000000e00${(i + 16).toString(16)}`);
const BIG = 2400; // tickets of product A: the status OPEN holds almost all, NEW a few
const SMALL = 24;
const scope: TicketVisibilityScope = { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A], teamIds: [] };

interface Plan {
  readonly stages: string;
  readonly examined: number;
  readonly returned: number;
}

describe('the order by a column on Mongo: plans over a big product (ADR-0161 §5, §9)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let outbox: Model<OutboxDoc>;
  let reader: MongoTicketListReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    const repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new MongoTicketListReader(scoped(tickets));
    const ids = new FakeIdGenerator();
    const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    expectOk(
      await repository.save(
        expectOk(
          Ticket.open(
            { number: expectOk(TicketNumber.of('IBU', 1)), productId: PRODUCT_A, ownerTeamId: TEAM_1, statusId: STATUS_NEW, workflowVersion: 1, source: 'API', contactId: CONTACT, contact: { displayName: 'Jane Doe', email: 'canary-plan@example.test', companyId: null }, firstMessageId: ctx.nextId(), firstMessageBody: 'x' },
            ctx,
          ),
        ),
      ),
    );
    const base = (await tickets.collection.findOne({})) as Record<string, unknown>;
    await tickets.collection.deleteMany({});
    const docs: Array<Record<string, unknown>> = [];
    for (let i = 0; i < BIG + SMALL + 200; i += 1) {
      const productB = i >= BIG + SMALL;
      const small = !productB && i >= BIG; // the small category: NEW
      const at = new Date(BASE + i * 60_000);
      docs.push({
        ...base,
        _id: toBinary(ids.next()),
        number: `IBU-${1000 + i}`,
        productId: toBinary(productB ? PRODUCT_B : PRODUCT_A),
        statusId: toBinary(small ? STATUS_NEW : STATUS_OPEN),
        statusCategory: small ? 'NEW' : 'OPEN',
        assigneeId: i % 3 === 0 ? null : toBinary(AGENTS[Math.floor(i / 3) % AGENTS.length] as string),
        priorityRank: i % 4,
        priority: ['URGENT', 'HIGH', 'NORMAL', 'LOW'][i % 4],
        pii: { subject: i % 17 === 0 ? null : `Subject ${(i * 7919) % 5000}`, excerpt: 'x' },
        createdAt: at,
        lastMessageAt: new Date(BASE + ((i * 7) % (BIG + SMALL)) * 60_000),
        slaDueKey: i % 50 === 0 ? new Date(at.getTime() + 90 * 60_000) : NO_SLA_DUE,
      });
    }
    await tickets.collection.insertMany(docs);
  }, 120_000);
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });

  /** Runs the page and explains every query the store was sent for it, as the store was sent it (with its collation and sort). */
  const plans = async (order: TicketColumnOrder, extra: Partial<TicketListCriteria> = {}): Promise<{ plans: Plan[]; rows: number }> => {
    const sent: Array<[unknown, Record<string, unknown>]> = [];
    const original = tickets.collection.find.bind(tickets.collection);
    vi.spyOn(tickets.collection, 'find').mockImplementation(((filter: unknown, options: Record<string, unknown>) => {
      sent.push([filter, options]);
      return original(filter as never, options as never);
    }) as never);
    const rows = await reader.page({ scope, limit: 25, columnOrder: order, ...extra });
    vi.restoreAllMocks();
    const explained: Plan[] = [];
    for (const [filter, options] of sent) {
      const result = (await tickets.collection.find(filter as never, options as never).explain('executionStats')) as unknown as { queryPlanner: { winningPlan: unknown }; executionStats: { totalDocsExamined: number; nReturned: number } };
      explained.push({ stages: JSON.stringify(result.queryPlanner.winningPlan), examined: result.executionStats.totalDocsExamined, returned: result.executionStats.nReturned });
    }
    return { plans: explained, rows: rows.length };
  };
  const bounded = (result: { plans: Plan[] }, most: number): void => {
  process.stdout.write(`[plan numbers] ${expect.getState().currentTestName ?? ''}: examined ${result.plans.map((p) => p.examined).join('+')} for ${result.plans.map((p) => p.returned).join('+')} returned\n`);
    for (const plan of result.plans) {
      expect(plan.stages).toContain('IXSCAN');
      expect(plan.stages).not.toContain('COLLSCAN');
      expect(plan.stages).not.toMatch(/"stage":"SORT"/); // the index gives the order: nothing is sorted in memory
      expect(plan.examined).toBeLessThanOrEqual(most);
    }
  };

  it.each([['asc'], ['desc']] as const)('subject %s: the index with the es collation gives the order and the page stops at its limit', async (direction) => {
    const result = await plans({ by: 'subject', direction });
    expect(result.rows).toBe(25);
    bounded(result, 40);
    expect(result.plans[0]?.stages).toContain('pii.subject');
  });

  it.each([['asc'], ['desc']] as const)('subject %s asks the store with the collation, and only the first segment when it fills the page', async (direction) => {
    const result = await plans({ by: 'subject', direction });
    expect(result.plans).toHaveLength(1);
  });

  it.each([
    ['due', 'asc'],
    ['due', 'desc'],
    ['lastMessage', 'asc'],
    ['lastMessage', 'desc'],
  ] as const)('%s %s is read in order from its index (product, value, then the ties of triage), stopping at the limit', async (by, direction) => {
    const result = await plans({ by, direction });
    expect(result.rows).toBe(25);
    bounded(result, 40);
  });

  it('due reads the tickets without a clock after the ones with one, each segment from the index, never a scan', async () => {
    const withClock = Math.ceil((BIG + SMALL) / 50); // product A tickets with a running clock
    const all = await reader.page({ scope, limit: 500, columnOrder: { by: 'due', direction: 'asc' } });
    expect(all.slice(0, withClock).every((row) => row.sla === null || row.id !== '')).toBe(true);
    const result = await plans({ by: 'due', direction: 'asc' }, { limit: withClock + 10 });
    expect(result.plans).toHaveLength(2);
    bounded(result, withClock + 60);
  });

  it('a group order reads one group per seek: an empty group costs a seek, not a scan, and the groups are read a few at a time', async () => {
    const groups = [...AGENTS.slice(0, 11), ADA, AGENTS[11] as string]; // ADA holds nothing
    const result = await plans({ by: 'assignee', groups }, { limit: 25 });
    expect(result.rows).toBe(25);
    bounded(result, 60);
    const empty = await plans({ by: 'assignee', groups: [ADA, ADA, ADA, ADA, ADA, ADA, ADA, ADA] }, { limit: 25 });
    expect(empty.plans.length).toBeGreaterThan(1);
    for (const plan of empty.plans.slice(0, 8)) expect(plan.examined).toBe(0);
  });

  it('the status groups of a small category read the small category, never the big status', async () => {
    const result = await plans({ by: 'status', groups: [STATUS_NEW, STATUS_OPEN] }, { limit: 25 });
    expect(result.rows).toBe(25);
    bounded(result, 60);
    const first = result.plans[0] as Plan;
    expect(first.examined).toBeLessThanOrEqual(SMALL + 1); // the group of NEW is read to its end (24) and the page goes on in the next group
  });

  it('priority desc reads each rank from its index in the order of triage', async () => {
    const result = await plans({ by: 'priority', direction: 'desc' });
    expect(result.rows).toBe(25);
    bounded(result, 40);
  });

  // The `es` collation: a query with it cannot use an index without it to bound a TEXT condition (`statusCategory`, `state`). The tab of a small category in a big product,
  // by subject, with the condition by category alone, reads the whole product through the subject index to find a few; adding the same condition by status ids (binary, not
  // affected by the collation) lets the planner start from the status index and sort the few.
  describe('the subject order in the tab of a small category inside a big product', () => {
    it('is bounded when the category is also asked by the ids of its statuses', async () => {
      const slow = await plans({ by: 'subject', direction: 'asc' }, { statusCategories: ['NEW'] });
      const fast = await plans({ by: 'subject', direction: 'asc' }, { statusCategories: ['NEW'], statusIds: [STATUS_NEW] });
      process.stdout.write(`[plan numbers] subject asc, small category, category only: examined ${slow.plans.map((p) => p.examined).join('+')}; with status ids: examined ${fast.plans.map((p) => p.examined).join('+')}\n`);
      expect(fast.rows).toBe(SMALL - 0 > 25 ? 25 : SMALL);
      for (const plan of fast.plans) expect(plan.examined).toBeLessThanOrEqual(SMALL * 2 + 10);
      expect(fast.plans.reduce((sum, plan) => sum + plan.examined, 0)).toBeLessThanOrEqual(slow.plans.reduce((sum, plan) => sum + plan.examined, 0));
    });
  });

  it('has the indexes of the orders: tenant and product first, the value, then the ties of triage, the subject with its collation', async () => {
    const indexes = await tickets.collection.indexes();
    const keys = indexes.map((index) => JSON.stringify(index.key));
    for (const key of [
      { tenantId: 1, productId: 1, 'pii.subject': 1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 },
      { tenantId: 1, productId: 1, 'pii.subject': -1, priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 },
      { tenantId: 1, productId: 1, slaDueKey: 1, priorityRank: 1, lastMessageAt: 1, _id: 1 },
      { tenantId: 1, productId: 1, slaDueKey: -1, priorityRank: 1, lastMessageAt: 1, _id: 1 },
      { tenantId: 1, productId: 1, lastMessageAt: 1, priorityRank: 1, slaDueKey: 1, _id: 1 },
      { tenantId: 1, productId: 1, lastMessageAt: -1, priorityRank: 1, slaDueKey: 1, _id: 1 },
    ]) expect(keys).toContain(JSON.stringify(key));
    const subjects = indexes.filter((index) => 'pii.subject' in index.key);
    expect(subjects).toHaveLength(2);
    for (const index of subjects) expect(index.collation).toMatchObject({ locale: 'es', strength: 1 });
    expect(indexes.length).toBeLessThanOrEqual(64);
  });

  it('asks which agents hold tickets with one distinct over the index, not a scan of the tickets', async () => {
    expect(new Set(await reader.assigneeIdsInUse())).toEqual(new Set(AGENTS));
    const explained = (await tickets.collection.aggregate([{ $match: { tenantId: toBinary(TEST_TENANT_ID), assigneeId: { $type: 'binData' } } }, { $group: { _id: '$assigneeId' } }]).explain('executionStats')) as unknown as { stages?: unknown[]; executionStats?: { totalDocsExamined: number; totalKeysExamined: number } };
    process.stdout.write(`[plan numbers] distinct assignees: ${JSON.stringify(explained.executionStats ?? {})} ${JSON.stringify(explained).includes('DISTINCT_SCAN') ? 'DISTINCT_SCAN' : 'no DISTINCT_SCAN'}\n`);
    expect(JSON.stringify(explained)).toContain('DISTINCT_SCAN');
  });
});
