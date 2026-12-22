import { ticketListSchema, ticketSearchPageSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { COMPANY_TAGS_FOLLOW_UP_WAIT_MS } from '../src/ticketing/infrastructure/messaging/ticket-company-tags.handler.js';
import { configurationWorld } from './support/configuration-world.js';
import { SECRET_BODY } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

interface Row {
  readonly id: string;
  readonly tagIds: readonly string[];
  readonly companyTagIds: readonly string[];
}

/**
 * The inbox shows and filters by the tags of a ticket and of its company, through the real app and the outbox (ADR-0091 §4, §8): the company's tags reach its tickets as a
 * read field kept by a consumer and a scheduled walk, closed and discarded tickets included, and both filters apply to the list, the counts of the board and the search.
 */
describe('tickets through the app: the tags in the inbox', () => {
  const world = configurationWorld({ scheduler: { enabled: false } }); // the runner is driven by hand: its own loop, every 2 s, would run a task before a test reads it
  const { w } = world;

  const jane = (): Promise<Headers> => w.customer({ sub: 'jane-1' });
  const john = (): Promise<Headers> => w.customer({ sub: 'john-1', email: 'john.canary@acme.example.com', name: 'John Canary' });
  const openFor = async (customer: Promise<Headers>): Promise<string> => {
    const res = await w.as(w.http.post('/v1/tickets'), await customer).send({ body: SECRET_BODY }).expect(201);
    w.clock.advance({ minutes: 1 });
    return (res.body as { id: string }).id;
  };
  const tag = async (admin: Headers, name: string): Promise<string> => ((await w.as(w.http.post(`/v1/products/${w.productA}/tags`), admin).send({ name }).expect(201)).body as { id: string }).id;
  const company = async (name: string): Promise<string> => ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name }).expect(201)).body as { id: string }).id;
  const setCompanyTags = (admin: Headers, companyId: string, tagIds: readonly string[]) => w.as(w.http.put(`/v1/products/${w.productA}/company-tags/${companyId}`), admin).send({ tagIds }).expect(200);
  const link = (admin: Headers, ticketId: string, companyId: string | null) => w.as(w.http.put(`/v1/tickets/${ticketId}/customer-company`), admin).send({ companyId }).expect(204);
  const tagTicket = (ticketId: string, add: readonly string[]) => w.as(w.http.post(`/v1/tickets/${ticketId}/tags`), w.agent(w.ada)).send({ add, remove: [] }).expect(200);
  const list = async (query: string): Promise<Row[]> => {
    const res = await w.as(w.http.get(`/v1/tickets?productId=${w.productA}&${query}`), w.agent(w.ada)).expect(200);
    return ticketListSchema.parse(res.body).items;
  };
  const ids = async (query: string): Promise<Set<string>> => new Set((await list(query)).map((row) => row.id));
  /** The outbox, then the walks it scheduled for the companies whose tags changed. */
  const settle = async (): Promise<void> => {
    await w.dispatcher.drain();
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
  };
  const stored = async (ticketId: string): Promise<string[]> => (((await w.stored(ticketId))?.['companyTagIds'] ?? []) as Parameters<typeof fromBinary>[0][]).map(fromBinary);

  it('shows the ticket\'s tags and its company\'s apart in each row, and filters by either: any of the values of one, every filter given', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [churn, migration, sales] = [await tag(admin, 'Riesgo de churn'), await tag(admin, 'En migración'), await tag(admin, 'Ventas')];
    const [acme, globex] = [await company('Acme'), await company('Globex')];
    const [janes, johns, plain] = [await openFor(jane()), await openFor(john()), await openFor(w.customer({ sub: 'ann-1', email: 'ann@example.com', name: 'Ann' }))];
    await link(admin, janes, acme);
    await link(admin, johns, globex);
    await setCompanyTags(admin, acme, [churn, migration]);
    await setCompanyTags(admin, globex, [migration]);
    await tagTicket(janes, [sales]);
    await tagTicket(plain, [churn]);
    await settle();

    const rows = await list('');
    expect(rows.find((row) => row.id === janes)).toMatchObject({ tagIds: [sales], companyTagIds: [churn, migration] });
    expect(rows.find((row) => row.id === johns)).toMatchObject({ tagIds: [], companyTagIds: [migration] });
    expect(rows.find((row) => row.id === plain)).toMatchObject({ tagIds: [churn], companyTagIds: [] });
    expect(await ids(`companyTagId=${churn}`)).toEqual(new Set([janes]));
    expect(await ids(`companyTagId=${churn}&companyTagId=${migration.toUpperCase()}`)).toEqual(new Set([janes, johns]));
    expect(await ids(`tagId=${churn}`)).toEqual(new Set([plain])); // a ticket's tag is not its company's
    expect(await ids(`tagId=${sales}&companyTagId=${migration}`)).toEqual(new Set([janes]));
    expect(await ids(`tagId=${sales}&companyTagId=${churn}&assignee=unassigned`)).toEqual(new Set([janes]));
    expect(w.problem(await w.as(w.http.get('/v1/tickets?tagId=churn'), w.agent(w.ada)).expect(422)).code).toBe('VALIDATION_FAILED');

    // The counts of the board and the rows of a search share the criteria.
    const counts = (await w.as(w.http.get(`/v1/tickets/status-counts?productId=${w.productA}&companyTagId=${migration}`), w.agent(w.ada)).expect(200)).body as { counts: Array<{ count: number }> };
    expect(counts.counts.reduce((sum, row) => sum + row.count, 0)).toBe(2);
    const found = ticketSearchPageSchema.parse((await w.as(w.http.post('/v1/tickets/search'), w.agent(w.ada)).send({ q: '4242', companyTagId: [churn] }).expect(200)).body);
    expect(found.items.map((item) => item.id)).toEqual([janes]);
  });

  it('follows the company: a change of its tags reaches its closed and discarded tickets, a ticket that changes company takes the new one\'s, and one opened later has its company tags', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [churn, migration] = [await tag(admin, 'Churn'), await tag(admin, 'Migración')];
    const [acme, globex] = [await company('Acme'), await company('Globex')];
    const [closed, discarded, moving] = [await openFor(jane()), await openFor(jane()), await openFor(jane())];
    await link(admin, closed, acme);
    await link(admin, discarded, acme);
    await link(admin, moving, acme);
    await setCompanyTags(admin, acme, [churn]);
    await setCompanyTags(admin, globex, [migration]);
    await settle();
    await w.connection.collection('tickets').updateOne({ _id: toBinary(closed) }, { $set: { statusCategory: 'CLOSED' } });
    await w.as(w.http.post(`/v1/tickets/${discarded}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);

    await setCompanyTags(admin, acme, [migration, churn]);
    await link(admin, moving, globex);
    await settle();
    expect(await stored(closed)).toEqual([migration, churn]);
    expect(await stored(discarded)).toEqual([migration, churn]);
    expect(await stored(moving)).toEqual([migration]);
    expect(await ids(`discarded=true&companyTagId=${churn}`)).toEqual(new Set([discarded]));

    const later = await openFor(jane()); // the last link took Jane herself to Globex: her new ticket's snapshot has it
    await settle();
    expect(await stored(later)).toEqual([migration]);

    await setCompanyTags(admin, acme, []);
    await setCompanyTags(admin, globex, []);
    await link(admin, moving, null);
    await settle();
    for (const ticket of [closed, discarded, moving, later]) expect(await stored(ticket)).toEqual([]);
  });

  describe('a company whose tags change again before its walk ran, on the real scheduler and the real inbox transaction', () => {
    const WALK = 'ticketing.refresh-company-tags';
    const FOLLOW_UP = 'ticketing.refresh-company-tags-follow-up';
    const runner = () => w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
    const tasksOf = (type: string, companyId: string) => w.connection.collection('scheduled_tasks').find({ type, 'payload.companyId': companyId }).sort({ createdAt: 1, _id: 1 }).toArray();
    const onlyTaskOf = async (type: string, companyId: string) => {
      const tasks = await tasksOf(type, companyId);
      expect(tasks).toHaveLength(1);
      return tasks[0] as NonNullable<(typeof tasks)[number]>;
    };
    /** Every change of the company's tags was handled at the first attempt: published, nothing retried or failed, one inbox row each. */
    const expectHandledOnce = async (changes: number): Promise<void> => {
      const rows = await w.connection.collection('outbox').find({ type: 'products.company-tags-changed' }).toArray();
      expect(rows.map(({ status, attempts, lastError }) => ({ status, attempts, lastError }))).toEqual(Array.from({ length: changes }, () => ({ status: 'published', attempts: 1, lastError: null })));
      expect(await w.connection.collection('inbox').countDocuments({ consumer: 'ticketing-company-tags', eventType: 'products.company-tags-changed' })).toBe(changes);
    };
    const expectNoFailedTask = async (): Promise<void> => expect(await w.connection.collection('scheduled_tasks').countDocuments({ status: 'FAILED' })).toBe(0);
    const arrange = async () => {
      const admin = await world.productAdminOf(w.productA);
      const [first, second, third] = [await tag(admin, 'Primera'), await tag(admin, 'Segunda'), await tag(admin, 'Tercera')];
      const acme = await company('Acme');
      const ticket = await openFor(jane());
      await link(admin, ticket, acme);
      await settle();
      return { admin, first, second, third, acme, ticket };
    };

    it('keeps both tasks and the event at its first attempt, then converges on the last set through the walk and the follow-up it left', async () => {
      const { admin, first, second, third, acme, ticket } = await arrange();
      await setCompanyTags(admin, acme, [first]);
      await setCompanyTags(admin, acme, [second]);
      await w.dispatcher.drain();

      expect(await onlyTaskOf(WALK, acme)).toMatchObject({ status: 'PENDING', attempts: 0, dedupeKey: `${WALK}:${w.productA}:${acme}` });
      expect(await onlyTaskOf(FOLLOW_UP, acme)).toMatchObject({ status: 'PENDING', attempts: 0, dedupeKey: `${WALK}:${w.productA}:${acme}:follow-up` });
      await expectHandledOnce(2);
      expect(await stored(ticket)).toEqual([]); // nothing ran yet

      // A third change, deduplicated against both tasks at once: it answers each without an error, inside the same kind of transaction.
      await setCompanyTags(admin, acme, [third, second]);
      await w.dispatcher.drain();
      await onlyTaskOf(WALK, acme);
      await onlyTaskOf(FOLLOW_UP, acme);
      await expectHandledOnce(3);

      await runner().runDue();
      w.clock.advance({ milliseconds: COMPANY_TAGS_FOLLOW_UP_WAIT_MS });
      await runner().runDue();

      expect(await stored(ticket)).toEqual([third, second]);
      expect(await onlyTaskOf(FOLLOW_UP, acme)).toMatchObject({ status: 'COMPLETED' });
      const walks = await tasksOf(WALK, acme);
      expect(walks.filter((walk) => walk['status'] !== 'COMPLETED')).toEqual([]);
      await expectNoFailedTask();
      await expectHandledOnce(3);
    });

    it('survives two changes handled at the same moment, each in its own inbox transaction: neither is retried and both tasks exist', async () => {
      const { admin, first, second, acme, ticket } = await arrange();
      await setCompanyTags(admin, acme, [first]);
      await setCompanyTags(admin, acme, [second]);
      await Promise.all([w.dispatcher.drain(), w.dispatcher.drain()]);

      await onlyTaskOf(WALK, acme);
      await onlyTaskOf(FOLLOW_UP, acme);
      await expectHandledOnce(2);

      await runner().runDue();
      w.clock.advance({ milliseconds: COMPANY_TAGS_FOLLOW_UP_WAIT_MS });
      await runner().runDue();
      expect(await stored(ticket)).toEqual([second]);
      await expectNoFailedTask();
    });

    it('defers the follow-up without spending an attempt while the walk is there, and hands over to a fresh walk that reads a change the first one missed', async () => {
      const { admin, first, second, third, acme, ticket } = await arrange();
      await setCompanyTags(admin, acme, [first]);
      await setCompanyTags(admin, acme, [second]);
      await w.dispatcher.drain();
      const tasks = w.connection.collection('scheduled_tasks');
      const start = w.clock.now().getTime();
      // The walk is not due yet, so the runner takes the follow-up alone, on a fixed order.
      await tasks.updateOne({ type: WALK, 'payload.companyId': acme }, { $set: { runAt: new Date(start + COMPANY_TAGS_FOLLOW_UP_WAIT_MS + 2000) } });

      expect(await runner().runDue()).toBe(1);
      const deferred = await onlyTaskOf(FOLLOW_UP, acme);
      expect(deferred).toMatchObject({ status: 'PENDING', attempts: 0, runAt: new Date(start + COMPANY_TAGS_FOLLOW_UP_WAIT_MS), deferredSince: new Date(start), dedupeKey: `${WALK}:${w.productA}:${acme}:follow-up` });
      await onlyTaskOf(WALK, acme);

      w.clock.advance({ milliseconds: COMPANY_TAGS_FOLLOW_UP_WAIT_MS });
      expect(await runner().runDue()).toBe(1);
      expect(await onlyTaskOf(FOLLOW_UP, acme)).toMatchObject({ status: 'PENDING', attempts: 0, runAt: new Date(start + 2 * COMPANY_TAGS_FOLLOW_UP_WAIT_MS), deferredSince: new Date(start) });
      expect(await stored(ticket)).toEqual([]);

      // The walk runs alone and finishes on the set it read.
      w.clock.advance({ milliseconds: 2000 });
      expect(await runner().runDue()).toBe(1);
      expect(await stored(ticket)).toEqual([second]);
      expect(await onlyTaskOf(WALK, acme)).toMatchObject({ status: 'COMPLETED' });

      // A change past that walk's last read, whose event nobody handled yet: only the follow-up can bring it here.
      await setCompanyTags(admin, acme, [third]);
      w.clock.advance({ milliseconds: 3000 });
      expect(await runner().runDue()).toBe(2); // the follow-up, then the walk it scheduled
      expect(await stored(ticket)).toEqual([third]);
      expect(await onlyTaskOf(FOLLOW_UP, acme)).toMatchObject({ status: 'COMPLETED', attempts: 1 });
      expect(await tasksOf(WALK, acme)).toMatchObject([{ status: 'COMPLETED' }, { status: 'COMPLETED' }]);
      await expectNoFailedTask();

      // The event, handled late, finds no task of the company: a walk of its own, no follow-up.
      await w.dispatcher.drain();
      await runner().runDue();
      expect(await stored(ticket)).toEqual([third]);
      expect(await tasksOf(WALK, acme)).toHaveLength(3);
      await onlyTaskOf(FOLLOW_UP, acme);
      await expectHandledOnce(3);
      await expectNoFailedTask();
    });
  });

  it('never writes the field from a ticket\'s own change: tagging or saving a ticket keeps its company\'s tags, and none of it reaches the ticket\'s history', async () => {
    const admin = await world.productAdminOf(w.productA);
    const churn = await tag(admin, 'Churn');
    const acme = await company('Acme');
    const ticket = await openFor(jane());
    await link(admin, ticket, acme);
    await setCompanyTags(admin, acme, [churn]);
    await settle();
    await tagTicket(ticket, [churn]);
    await w.as(w.http.put(`/v1/tickets/${ticket}/priority`), w.agent(w.ada)).send({ priority: 'URGENT' }).expect(204);
    expect(await stored(ticket)).toEqual([churn]);
    await settle();
    expect(await w.connection.collection('ticket_activity').countDocuments({ type: 'products.company-tags-changed' })).toBe(0);
  });
});
