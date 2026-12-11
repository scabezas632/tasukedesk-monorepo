import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeWorkflowMigrationDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketMigrationRepository } from '../../../../test/in-memory/in-memory-ticket-migration.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import { ProductConfigurationPolicy } from '../../../shared/kernel/product-configuration.policy.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { InvalidStatusMappingError, StatusMappingRequiredError, TicketMigrationInProgressError, TicketMigrationNotFoundError } from '../../domain/ticket-migration.errors.js';
import { GetTicketMigration } from '../get-ticket-migration.js';
import { PreviewTicketMigration } from '../preview-ticket-migration.js';
import { StartTicketMigration } from '../start-ticket-migration.js';
import { ticketMigrationTaskOf } from '../ticket-migration-task.js';
import {
  ADMIN, ARCHIVED_STATUS, CLOSED_STATUS, DEAD_END, NEW_STATUS, OPEN_STATUS, OTHER_PRODUCT, PRODUCT, SOLVED_DEAD_END, SOLVED_STATUS, UNKNOWN_STATUS, aTicketIn, adminOf, currentSource,
} from './ticket-migration-fixtures.js';

/** ADR-0142 §4, §5, §7, §8: the preview, the request and the reading of a pass. */
describe('PreviewTicketMigration, StartTicketMigration and GetTicketMigration (ADR-0142)', () => {
  const clock = new FakeClock(new Date('2026-12-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let directory: FakeWorkflowMigrationDirectory;
  let tickets: InMemoryTicketRepository;
  let migrations: InMemoryTicketMigrationRepository;
  let scheduler: InMemoryScheduler;
  let preview: PreviewTicketMigration;
  let start: StartTicketMigration;
  let get: GetTicketMigration;

  const stored = async (statusId: string, category: StatusCategory, version = 1, productId = PRODUCT): Promise<string> => {
    const ticket = aTicketIn(system(), statusId, category, version, productId);
    expectOk(await tickets.save(ticket));
    return ticket.id;
  };
  const request = (statusMapping: readonly { fromStatusId: string; toStatusId: string }[] = [], overrides: { toVersion?: number; actor?: ReturnType<typeof adminOf> } = {}) =>
    start.execute({ actor: overrides.actor ?? adminOf(), productId: PRODUCT, toVersion: overrides.toVersion ?? 3, statusMapping, correlationId: 'corr-1' });

  beforeEach(() => {
    directory = new FakeWorkflowMigrationDirectory();
    directory.set(PRODUCT, currentSource());
    tickets = new InMemoryTicketRepository();
    migrations = new InMemoryTicketMigrationRepository();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const policy = new ProductConfigurationPolicy();
    preview = new PreviewTicketMigration(policy, directory, tickets, migrations);
    start = new StartTicketMigration(policy, directory, tickets, migrations, scheduler, new InMemoryUnitOfWork(), contexts);
    get = new GetTicketMigration(policy, migrations, tickets);
  });

  describe('preview', () => {
    it('counts the tickets below the current version and lists the statuses without a way out, archived ones included, with their tickets', async () => {
      await stored(NEW_STATUS, StatusCategory.NEW, 1);
      await stored(OPEN_STATUS, StatusCategory.OPEN, 2);
      await stored(ARCHIVED_STATUS, StatusCategory.OPEN, 1);
      await stored(DEAD_END, StatusCategory.WAITING_CUSTOMER, 1);
      await stored(DEAD_END, StatusCategory.WAITING_CUSTOMER, 2);
      await stored(DEAD_END, StatusCategory.WAITING_CUSTOMER, 3); // already on the current version
      await stored(CLOSED_STATUS, StatusCategory.CLOSED, 1); // immutable
      await stored(DEAD_END, StatusCategory.WAITING_CUSTOMER, 1, OTHER_PRODUCT);

      const view = expectOk(await preview.execute({ actor: adminOf(), productId: PRODUCT }));

      expect(view.toVersion).toBe(3);
      expect(view.ticketCount).toBe(5);
      expect([...view.statusesToMap].sort((a, b) => a.statusId.localeCompare(b.statusId))).toEqual([
        { statusId: ARCHIVED_STATUS, category: 'OPEN', archived: true, ticketCount: 1 },
        { statusId: DEAD_END, category: 'WAITING_CUSTOMER', archived: false, ticketCount: 2 },
      ]);
      expect(view.runningMigrationId).toBeNull();
      expect(view.latestMigrationId).toBeNull();
    });

    it('says which pass is running and which is the newest', async () => {
      const { migrationId } = expectOk(await request());
      const view = expectOk(await preview.execute({ actor: adminOf(), productId: PRODUCT }));
      expect(view).toMatchObject({ runningMigrationId: migrationId, latestMigrationId: migrationId });
    });

    it('is for the PRODUCT_ADMIN of the product only (golden rule 9), and an unknown product is not found', async () => {
      expectErr(await preview.execute({ actor: adminOf(PRODUCT, 'AGENT'), productId: PRODUCT }), ProductAdministrationNotAllowedError);
      expectErr(await preview.execute({ actor: adminOf(OTHER_PRODUCT), productId: PRODUCT }), ProductAdministrationNotAllowedError);
      expectErr(await preview.execute({ actor: adminOf(OTHER_PRODUCT), productId: OTHER_PRODUCT }), ProductNotFoundError);
    });
  });

  describe('start', () => {
    it('saves the pass with its destinations and schedules its task, and answers its id', async () => {
      await stored(NEW_STATUS, StatusCategory.NEW, 1);
      await stored(DEAD_END, StatusCategory.WAITING_CUSTOMER, 2);

      const { migrationId } = expectOk(await request([{ fromStatusId: DEAD_END, toStatusId: OPEN_STATUS }]));

      expect(migrations.snapshotOf(migrationId)).toMatchObject({
        productId: PRODUCT, toVersion: 3, state: 'RUNNING', ticketTotal: 2, passed: 0, requestedBy: ADMIN, statusMapping: [{ fromStatusId: DEAD_END, toStatusId: OPEN_STATUS }],
      });
      expect(scheduler.tasks).toEqual([expect.objectContaining({ ...ticketMigrationTaskOf(migrationId, clock.now()), status: 'PENDING' })]);
      expect(migrations.outbox.map((event) => event.type)).toEqual(['ticketing.ticket-migration-requested']);
      expect(migrations.outbox[0]?.payload).toEqual({ migrationId, productId: PRODUCT, to: 3, fromStatusIds: [DEAD_END], toStatusIds: [OPEN_STATUS] });
      expect(migrations.outbox[0]?.actor).toMatchObject({ type: 'AGENT', id: ADMIN });
    });

    it('is for the PRODUCT_ADMIN of the product only, and writes and schedules nothing otherwise', async () => {
      expectErr(await request([], { actor: adminOf(PRODUCT, 'AGENT') }), ProductAdministrationNotAllowedError);
      expectErr(await request([], { actor: adminOf(OTHER_PRODUCT) }), ProductAdministrationNotAllowedError);
      expect(scheduler.tasks).toHaveLength(0);
      expect(migrations.outbox).toHaveLength(0);
    });

    it('refuses a version that is not the current one any more with the answer of publishing (CONCURRENT_MODIFICATION)', async () => {
      expectErr(await request([], { toVersion: 2 }), ConcurrencyError);
      expectErr(await request([], { toVersion: 4 }), ConcurrencyError);
      expect(scheduler.tasks).toHaveLength(0);
    });

    it('refuses a second pass while one runs in the product, naming it; another product may have its own', async () => {
      const { migrationId } = expectOk(await request());
      const refused = expectErr(await request(), TicketMigrationInProgressError);
      expect(refused.migrationId).toBe(migrationId);
      expect(scheduler.tasks).toHaveLength(1);
    });

    it('refuses a status with tickets and without a way out that has no destination, naming every one (STATUS_MAPPING_REQUIRED)', async () => {
      await stored(ARCHIVED_STATUS, StatusCategory.OPEN, 1);
      await stored(DEAD_END, StatusCategory.WAITING_CUSTOMER, 1);
      await stored(SOLVED_DEAD_END, StatusCategory.SOLVED, 1);
      const refused = expectErr(await request([{ fromStatusId: SOLVED_DEAD_END, toStatusId: SOLVED_STATUS }]), StatusMappingRequiredError);
      expect([...refused.statusIds].sort()).toEqual([ARCHIVED_STATUS, DEAD_END].sort());
      expect(migrations.outbox).toHaveLength(0);
    });

    it('needs no destination for a status without tickets, nor for one that already has a way out', async () => {
      await stored(NEW_STATUS, StatusCategory.NEW, 1);
      await stored(DEAD_END, StatusCategory.WAITING_CUSTOMER, 3); // on the current version: not in the pass
      expectOk(await request());
    });

    it.each([
      ['an origin that is not a status of the product', UNKNOWN_STATUS, OPEN_STATUS, UNKNOWN_STATUS, 'STATUS_UNKNOWN'],
      ['a destination that is not a status of the product', DEAD_END, UNKNOWN_STATUS, UNKNOWN_STATUS, 'STATUS_UNKNOWN'],
      ['an archived destination', DEAD_END, ARCHIVED_STATUS, ARCHIVED_STATUS, 'DESTINATION_ARCHIVED'],
      ['a destination without a way out', DEAD_END, SOLVED_DEAD_END, SOLVED_DEAD_END, 'DESTINATION_WITHOUT_EXIT'],
      ['a CLOSED destination', DEAD_END, CLOSED_STATUS, CLOSED_STATUS, 'DESTINATION_CLOSED'],
      ['a SOLVED destination from another category', DEAD_END, SOLVED_STATUS, SOLVED_STATUS, 'DESTINATION_SOLVED_FROM_OTHER_CATEGORY'],
    ] as const)('refuses %s (INVALID_STATUS_MAPPING), naming the status and the reason', async (_, from, to, statusId, reason) => {
      const refused = expectErr(await request([{ fromStatusId: from, toStatusId: to }]), InvalidStatusMappingError);
      expect([refused.statusId, refused.mappingReason]).toEqual([statusId, reason]);
      expect(scheduler.tasks).toHaveLength(0);
    });

    it('accepts a SOLVED destination from a SOLVED origin, and refuses the same origin twice', async () => {
      expectOk(await request([{ fromStatusId: SOLVED_DEAD_END, toStatusId: SOLVED_STATUS }]));
      migrationsReset();
      const twice = expectErr(await request([{ fromStatusId: DEAD_END, toStatusId: OPEN_STATUS }, { fromStatusId: DEAD_END, toStatusId: NEW_STATUS }]), InvalidStatusMappingError);
      expect([twice.statusId, twice.mappingReason]).toEqual([DEAD_END, 'ORIGIN_DUPLICATED']);
    });

    const migrationsReset = (): void => {
      migrations = new InMemoryTicketMigrationRepository();
      start = new StartTicketMigration(new ProductConfigurationPolicy(), directory, tickets, migrations, scheduler, new InMemoryUnitOfWork(), contexts);
    };
  });

  describe('get', () => {
    it('shows the pass with its counts, and each ticket that could not pass with its number', async () => {
      const { migrationId } = expectOk(await request());
      const refusedTicket = await stored(NEW_STATUS, StatusCategory.NEW, 1);
      const pass = (await migrations.findById(migrationId)).unwrap();
      pass.recordProgress({ passed: 4, statusChanged: 1, refused: [{ ticketId: refusedTicket, reason: 'OPEN_ESCALATIONS' }], cursor: null }, system());
      expectOk(await migrations.save(pass));

      const view = expectOk(await get.execute({ actor: adminOf(), productId: PRODUCT, migrationId }));

      const number = (await tickets.findById(refusedTicket)).unwrap().number;
      expect(view).toEqual({
        id: migrationId, productId: PRODUCT, toVersion: 3, state: 'RUNNING', ticketCount: 0, passedCount: 4, statusChangedCount: 1, refusedCount: 1,
        refused: [{ ticketId: refusedTicket, number, code: 'OPEN_ESCALATIONS' }], requestedAt: clock.now(), finishedAt: null,
      });
    });

    it('is for the PRODUCT_ADMIN of the product, and a pass of another product, an unknown one and an id that is not one are the same not found', async () => {
      const { migrationId } = expectOk(await request());
      expectErr(await get.execute({ actor: adminOf(PRODUCT, 'AGENT'), productId: PRODUCT, migrationId }), ProductAdministrationNotAllowedError);
      expectErr(await get.execute({ actor: adminOf(OTHER_PRODUCT), productId: OTHER_PRODUCT, migrationId }), TicketMigrationNotFoundError);
      expectErr(await get.execute({ actor: adminOf(), productId: PRODUCT, migrationId: '00000000-0000-7000-8000-0000000000f9' }), TicketMigrationNotFoundError);
      expectErr(await get.execute({ actor: adminOf(), productId: PRODUCT, migrationId: 'not-an-id' }), TicketMigrationNotFoundError);
    });
  });
});
