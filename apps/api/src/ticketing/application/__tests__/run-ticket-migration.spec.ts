import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeWorkflowMigrationDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketMigrationRepository } from '../../../../test/in-memory/in-memory-ticket-migration.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { ProductConfigurationPolicy } from '../../../shared/kernel/product-configuration.policy.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { workflowMigrationCorrelationOf } from '../../../shared/kernel/workflow-migration.js';
import { RunTicketMigration } from '../run-ticket-migration.js';
import { StartTicketMigration } from '../start-ticket-migration.js';
import {
  ARCHIVED_STATUS, CLOSED_STATUS, DEAD_END, NEW_STATUS, OPEN_STATUS, PRODUCT, SOLVED_DEAD_END, SOLVED_STATUS, aTicketIn, adminOf, currentSource,
} from './ticket-migration-fixtures.js';

/** ADR-0142 §1, §2, §4, §5, §6: the pass moves each ticket in its own unit of work, as the system, and reports what it could not. */
describe('RunTicketMigration (ADR-0142)', () => {
  const clock = new FakeClock(new Date('2026-12-11T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let directory: FakeWorkflowMigrationDirectory;
  let tickets: InMemoryTicketRepository;
  let migrations: InMemoryTicketMigrationRepository;
  let escalations: FakeOpenEscalationsReader;
  let start: StartTicketMigration;

  const stored = async (statusId: string, category: StatusCategory, version = 1): Promise<string> => {
    const ticket = aTicketIn(system(), statusId, category, version);
    expectOk(await tickets.save(ticket));
    return ticket.id;
  };
  const begin = async (mapping: readonly { fromStatusId: string; toStatusId: string }[] = []): Promise<string> =>
    expectOk(await start.execute({ actor: adminOf(), productId: PRODUCT, toVersion: 3, statusMapping: mapping, correlationId: 'corr-1' })).migrationId;
  const run = (migrationId: string, options: { pageSize?: number; maxPages?: number } = {}) =>
    new RunTicketMigration({ migrations, tickets, directory, escalations, sla: slaKeeper(), unitOfWork: new InMemoryUnitOfWork(), contexts, logger: new FakeAppLogger(), ...options }).execute({ tenantId: TEST_TENANT_ID, migrationId });
  const stateOf = async (ticketId: string) => {
    const ticket = (await tickets.findById(ticketId)).unwrap();
    return ticket.ticketState.type === 'PRODUCT' ? ticket.ticketState : undefined;
  };
  const eventsOf = (type: string) => tickets.outbox.filter((event) => event.type === type);

  beforeEach(() => {
    directory = new FakeWorkflowMigrationDirectory();
    directory.set(PRODUCT, currentSource());
    tickets = new InMemoryTicketRepository();
    migrations = new InMemoryTicketMigrationRepository();
    escalations = new FakeOpenEscalationsReader();
    start = new StartTicketMigration(new ProductConfigurationPolicy(), directory, tickets, migrations, new InMemoryScheduler(new FakeIdGenerator()), new InMemoryUnitOfWork(), contexts);
  });

  it('takes every ticket below the version to it, keeping the status of the ones that still have a way out, and records each as the system in the causal chain of the pass', async () => {
    const [a, b, solved] = [await stored(NEW_STATUS, StatusCategory.NEW, 1), await stored(OPEN_STATUS, StatusCategory.OPEN, 2), await stored(SOLVED_STATUS, StatusCategory.SOLVED, 1)];
    const migrationId = await begin();
    tickets.outbox.length = 0;

    expect(await run(migrationId)).toEqual({ complete: true });

    for (const id of [a, b, solved]) expect(await stateOf(id)).toMatchObject({ workflowVersion: 3 });
    expect(await stateOf(a)).toMatchObject({ statusId: NEW_STATUS, statusCategory: 'NEW' });
    expect(await stateOf(solved)).toMatchObject({ statusId: SOLVED_STATUS, statusCategory: 'SOLVED' });
    const changes = eventsOf('ticketing.ticket-workflow-version-changed');
    expect(changes.map((event) => event.aggregateId).sort()).toEqual([a, b, solved].sort());
    expect(changes.map((event) => event.payload).find((payload) => (payload as { ticketId: string }).ticketId === b)).toEqual({ ticketId: b, productId: PRODUCT, from: 2, to: 3, migrationId });
    for (const event of changes) {
      expect(event.actor).toEqual({ type: 'SYSTEM', id: 'workflow-migration' });
      expect(event.correlationId).toBe(workflowMigrationCorrelationOf(migrationId));
    }
    expect(eventsOf('ticketing.ticket-status-changed')).toHaveLength(0);
    expect(migrations.snapshotOf(migrationId)).toMatchObject({ state: 'COMPLETED', passed: 3, statusChanged: 0, refusedTotal: 0, finishedAt: clock.now() });
    expect(migrations.outbox.map((event) => event.type)).toEqual(['ticketing.ticket-migration-requested', 'ticketing.ticket-migration-finished']);
  });

  it('moves the tickets of a status without a way out to the destination chosen, with the status change as the system, the new version and the category it enters', async () => {
    const [archived, dead] = [await stored(ARCHIVED_STATUS, StatusCategory.OPEN, 1), await stored(DEAD_END, StatusCategory.WAITING_CUSTOMER, 2)];
    const migrationId = await begin([{ fromStatusId: ARCHIVED_STATUS, toStatusId: NEW_STATUS }, { fromStatusId: DEAD_END, toStatusId: OPEN_STATUS }]);
    tickets.outbox.length = 0;

    await run(migrationId);

    expect(await stateOf(archived)).toMatchObject({ statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 3 });
    expect(await stateOf(dead)).toMatchObject({ statusId: OPEN_STATUS, statusCategory: 'OPEN', workflowVersion: 3 });
    const moves = eventsOf('ticketing.ticket-status-changed');
    expect(moves).toHaveLength(2);
    const ofDead = moves.find((event) => event.aggregateId === dead);
    expect(ofDead?.payload).toMatchObject({ ticketId: dead, toStatusId: OPEN_STATUS, from: 'WAITING_CUSTOMER', to: 'OPEN', workflowVersion: 3 });
    expect(ofDead?.actor).toEqual({ type: 'SYSTEM', id: 'workflow-migration' });
    expect(ofDead?.correlationId).toBe(workflowMigrationCorrelationOf(migrationId));
    expect(migrations.snapshotOf(migrationId)).toMatchObject({ passed: 2, statusChanged: 2 });
  });

  it('leaves a ticket that would be resolved with an open escalation on its version and lists it; the others pass', async () => {
    const [blocked, fine] = [await stored(SOLVED_DEAD_END, StatusCategory.SOLVED, 1), await stored(SOLVED_DEAD_END, StatusCategory.SOLVED, 1)];
    escalations.open(blocked);
    const migrationId = await begin([{ fromStatusId: SOLVED_DEAD_END, toStatusId: SOLVED_STATUS }]);

    await run(migrationId);

    expect(await stateOf(blocked)).toMatchObject({ statusId: SOLVED_DEAD_END, workflowVersion: 1 });
    expect(await stateOf(fine)).toMatchObject({ statusId: SOLVED_STATUS, workflowVersion: 3 });
    expect(migrations.snapshotOf(migrationId)).toMatchObject({ state: 'COMPLETED', passed: 1, refusedTotal: 1, refused: [{ ticketId: blocked, reason: 'OPEN_ESCALATIONS' }] });
  });

  it('passes by the CLOSED, the discarded and the ones already on the version, and reads no ticket of another product', async () => {
    const [closed, current] = [await stored(CLOSED_STATUS, StatusCategory.CLOSED, 1), await stored(NEW_STATUS, StatusCategory.NEW, 3)];
    const discarded = aTicketIn(system(), NEW_STATUS, StatusCategory.NEW, 1);
    expectOk(discarded.discard('SPAM', system()));
    expectOk(await tickets.save(discarded));
    const migrationId = await begin();
    tickets.outbox.length = 0;

    await run(migrationId);

    expect(await stateOf(closed)).toMatchObject({ workflowVersion: 1 });
    expect(await stateOf(current)).toMatchObject({ workflowVersion: 3 });
    expect((await tickets.findById(discarded.id)).unwrap().ticketState.type).toBe('DISCARDED');
    expect(eventsOf('ticketing.ticket-workflow-version-changed')).toHaveLength(0);
    expect(migrations.snapshotOf(migrationId)).toMatchObject({ state: 'COMPLETED', passed: 0 });
  });

  it('refuses a ticket whose status needs a destination the request did not choose (it got there after the request), and one whose destination stopped being valid', async () => {
    const migrationId = await begin();
    const [missing, gone] = [await stored(DEAD_END, StatusCategory.WAITING_CUSTOMER, 1), await stored(ARCHIVED_STATUS, StatusCategory.OPEN, 1)];
    // The request chose the archived status itself as the destination of its tickets (as if it had been valid when asked): it takes no tickets now.
    const pass = (await migrations.findById(migrationId)).unwrap().toSnapshot();
    const withMapping = { ...pass, statusMapping: [{ fromStatusId: ARCHIVED_STATUS, toStatusId: ARCHIVED_STATUS }] };
    migrations.seed(withMapping);

    await run(migrationId);

    expect(await stateOf(missing)).toMatchObject({ workflowVersion: 1 });
    expect(await stateOf(gone)).toMatchObject({ workflowVersion: 1 });
    const refused = migrations.snapshotOf(migrationId)?.refused;
    expect(refused).toEqual(expect.arrayContaining([{ ticketId: missing, reason: 'STATUS_MAPPING_MISSING' }, { ticketId: gone, reason: 'DESTINATION_UNAVAILABLE' }]));
  });

  it('walks in pages up to its budget and answers that it is not complete, then goes on from the position it saved without reading a ticket twice', async () => {
    const created = [];
    for (let index = 0; index < 5; index += 1) created.push(await stored(NEW_STATUS, StatusCategory.NEW, index % 2 === 0 ? 1 : 2));
    const migrationId = await begin();
    tickets.outbox.length = 0;

    expect(await run(migrationId, { pageSize: 2, maxPages: 1 })).toEqual({ complete: false });
    expect(migrations.snapshotOf(migrationId)).toMatchObject({ state: 'RUNNING', passed: 2 });
    expect(await run(migrationId, { pageSize: 2, maxPages: 1 })).toEqual({ complete: false });
    expect(await run(migrationId, { pageSize: 2, maxPages: 1 })).toEqual({ complete: true });

    expect(migrations.snapshotOf(migrationId)).toMatchObject({ state: 'COMPLETED', passed: 5 });
    expect(eventsOf('ticketing.ticket-workflow-version-changed')).toHaveLength(5);
    for (const id of created) expect(await stateOf(id)).toMatchObject({ workflowVersion: 3 });
  });

  it('is idempotent: running a pass that ended, or running it again, changes nothing', async () => {
    await stored(NEW_STATUS, StatusCategory.NEW, 1);
    const migrationId = await begin();
    await run(migrationId);
    tickets.outbox.length = 0;
    const before = migrations.snapshotOf(migrationId);

    expect(await run(migrationId)).toEqual({ complete: true });
    expect(await run('00000000-0000-7000-8000-0000000000f9')).toEqual({ complete: true });

    expect(tickets.outbox).toHaveLength(0);
    expect(migrations.snapshotOf(migrationId)).toEqual(before);
  });

  it('ends superseded, with what it did kept, when a newer version was published; the tickets it did not reach stay as they are', async () => {
    const [first, second] = [await stored(NEW_STATUS, StatusCategory.NEW, 1), await stored(NEW_STATUS, StatusCategory.NEW, 2)];
    const migrationId = await begin();
    expect(await run(migrationId, { pageSize: 1, maxPages: 1 })).toEqual({ complete: false });
    directory.set(PRODUCT, currentSource(4));
    tickets.outbox.length = 0;

    expect(await run(migrationId, { pageSize: 1 })).toEqual({ complete: true });

    expect(migrations.snapshotOf(migrationId)).toMatchObject({ state: 'SUPERSEDED', passed: 1 });
    expect(await stateOf(first)).toMatchObject({ workflowVersion: 3 });
    expect(await stateOf(second)).toMatchObject({ workflowVersion: 2 });
    expect(eventsOf('ticketing.ticket-workflow-version-changed')).toHaveLength(0);
    expect(migrations.outbox.map((event) => (event.payload as { status?: string }).status)).toContain('SUPERSEDED');
  });

  it('tries a ticket three times when other writes win over it, then lists it and goes on', async () => {
    const [contested, fine] = await Promise.all([stored(NEW_STATUS, StatusCategory.NEW, 1), stored(OPEN_STATUS, StatusCategory.OPEN, 2)]);
    const migrationId = await begin();
    const save = tickets.save.bind(tickets);
    let attempts = 0;
    tickets.save = async (ticket) => {
      if (ticket.id === contested) {
        attempts += 1;
        return Err(new ConcurrencyError('Ticket', contested));
      }
      return save(ticket);
    };

    await run(migrationId);

    expect(attempts).toBe(3);
    expect(await stateOf(contested)).toMatchObject({ workflowVersion: 1 });
    expect(await stateOf(fine)).toMatchObject({ workflowVersion: 3 });
    expect(migrations.snapshotOf(migrationId)).toMatchObject({ state: 'COMPLETED', passed: 1, refused: [{ ticketId: contested, reason: 'CONCURRENT_MODIFICATION' }] });
  });
});
