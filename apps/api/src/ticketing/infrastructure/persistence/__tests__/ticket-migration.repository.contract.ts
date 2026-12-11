import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { TICKET_MIGRATION_FINISHED, TICKET_MIGRATION_REQUESTED, TicketMigration } from '../../../domain/ticket-migration.js';
import type { TicketMigrationRequest } from '../../../domain/ticket-migration.js';
import { TicketMigrationInProgressError } from '../../../domain/ticket-migration.errors.js';
import type { TicketMigrationRepository } from '../../../domain/ticket-migration.repository.js';

export interface TicketMigrationRepositoryWorld {
  readonly repository: TicketMigrationRepository;
  reset(): Promise<void>;
  /** The events written with the passes, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const ADMIN = '00000000-0000-7000-8000-0000000000e1';
const FROM = '00000000-0000-7000-8000-0000000000c1';
const TO = '00000000-0000-7000-8000-0000000000c2';
const TICKET = '00000000-0000-7000-8000-0000000000a1';

/** The suite both the in-memory and the Mongo pass repository must pass (ADR-0142 §5). */
export function ticketMigrationRepositoryContract(make: () => Promise<TicketMigrationRepositoryWorld>): void {
  let world: TicketMigrationRepositoryWorld;
  const clock = new FakeClock(new Date('2026-12-11T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const adminCtx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } as never }));
  const systemCtx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'workflow-migration' } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const requested = (overrides: Partial<TicketMigrationRequest> = {}): TicketMigration =>
    expectOk(TicketMigration.request({ productId: PRODUCT, toVersion: 3, statusMapping: [{ fromStatusId: FROM, toStatusId: TO }], ticketTotal: 40, ...overrides }, adminCtx()));
  const reload = async (id: string): Promise<TicketMigration> => (await world.repository.findById(id)).unwrap();

  it('stores a new pass with its event and reads it back', async () => {
    const migration = requested();
    expectOk(await world.repository.save(migration));
    expect((await reload(migration.id)).toSnapshot()).toEqual({ ...migration.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: TICKET_MIGRATION_REQUESTED, payload: { migrationId: migration.id, productId: PRODUCT, to: 3, fromStatusIds: [FROM], toStatusIds: [TO] } }]);
  });

  it('keeps the progress, the position of the walk and the tickets that could not pass, and the end with its event', async () => {
    const migration = requested();
    expectOk(await world.repository.save(migration));
    const loaded = await reload(migration.id);
    loaded.recordProgress({ passed: 30, statusChanged: 4, refused: [{ ticketId: TICKET, reason: 'OPEN_ESCALATIONS' }], cursor: { workflowVersion: 2, ticketId: TICKET } }, systemCtx());
    expectOk(await world.repository.save(loaded));
    const progressed = await reload(migration.id);
    expect(progressed.toSnapshot()).toEqual({ ...loaded.toSnapshot(), version: 2 });
    expect(progressed.cursor).toEqual({ workflowVersion: 2, ticketId: TICKET });
    expect(progressed.complete(systemCtx())).toBe(true);
    expectOk(await world.repository.save(progressed));
    expect((await reload(migration.id)).toSnapshot()).toMatchObject({ version: 3, state: 'COMPLETED', passed: 30, finishedAt: clock.now() });
    expect((await world.events()).map((event) => event.type)).toEqual([TICKET_MIGRATION_REQUESTED, TICKET_MIGRATION_FINISHED]);
  });

  it('finds the running pass of a product, and none once it ended or for another product', async () => {
    expect((await world.repository.findRunning(PRODUCT)).isNone()).toBe(true);
    const migration = requested();
    expectOk(await world.repository.save(migration));
    expect((await world.repository.findRunning(PRODUCT)).unwrap().id).toBe(migration.id);
    expect((await world.repository.findRunning(OTHER_PRODUCT)).isNone()).toBe(true);
    expect((await world.repository.findRunning('not-an-id')).isNone()).toBe(true);
    const loaded = await reload(migration.id);
    loaded.supersede(systemCtx());
    expectOk(await world.repository.save(loaded));
    expect((await world.repository.findRunning(PRODUCT)).isNone()).toBe(true);
  });

  it('finds the newest pass of a product of any state', async () => {
    expect((await world.repository.findLatest(PRODUCT)).isNone()).toBe(true);
    const first = requested({ toVersion: 2 });
    expectOk(await world.repository.save(first));
    const loaded = await reload(first.id);
    loaded.complete(systemCtx());
    expectOk(await world.repository.save(loaded));
    const second = requested({ toVersion: 3 });
    expectOk(await world.repository.save(second));
    expectOk(await world.repository.save(requested({ productId: OTHER_PRODUCT })));
    expect((await world.repository.findLatest(PRODUCT)).unwrap().id).toBe(second.id);
    expect((await world.repository.findLatest('not-an-id')).isNone()).toBe(true);
  });

  it('refuses a second running pass of the product and writes nothing; another product, or the same one after it ended, may start', async () => {
    const first = requested();
    expectOk(await world.repository.save(first));
    const second = requested();
    expectErr(await world.repository.save(second), TicketMigrationInProgressError);
    expect((await world.repository.findById(second.id)).isNone()).toBe(true);
    expect(await world.events()).toHaveLength(1);

    expectOk(await world.repository.save(requested({ productId: OTHER_PRODUCT })));
    const loaded = await reload(first.id);
    loaded.complete(systemCtx());
    expectOk(await world.repository.save(loaded));
    expectOk(await world.repository.save(second));
    expect((await world.repository.findRunning(PRODUCT)).unwrap().id).toBe(second.id);
  });

  it('lets each organization have its own running pass of the same product (ADR-0030)', async () => {
    expectOk(await world.repository.save(requested()));
    await inTenant(OTHER_TENANT_ID, async () => {
      const ctx = contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: OTHER_TENANT_ID, agentId: ADMIN, tenantAdmin: false, memberships: [], teamIds: [] } as never }));
      const other = expectOk(TicketMigration.request({ productId: PRODUCT, toVersion: 3, statusMapping: [], ticketTotal: 0 }, ctx));
      expectOk(await world.repository.save(other));
      expect((await world.repository.findRunning(PRODUCT)).unwrap().id).toBe(other.id);
    });
  });

  it('refuses a stale write with ConcurrencyError and writes nothing', async () => {
    const migration = requested();
    expectOk(await world.repository.save(migration));
    const [first, second] = [await reload(migration.id), await reload(migration.id)];
    first.recordProgress({ passed: 1, statusChanged: 0, refused: [], cursor: null }, systemCtx());
    expectOk(await world.repository.save(first));
    second.complete(systemCtx());
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect((await reload(migration.id)).toSnapshot()).toMatchObject({ state: 'RUNNING', passed: 1 });
  });

  it('finds a pass by its id in any letter case, and answers None for an unknown id or a value that is not one', async () => {
    const migration = TicketMigration.fromSnapshot({ ...requested().toSnapshot(), id: '00000000-0000-7000-8000-0000000000fe' });
    expectOk(await world.repository.save(migration));
    expect((await world.repository.findById('00000000-0000-7000-8000-0000000000FE')).unwrap().id).toBe(migration.id);
    expect((await world.repository.findById('00000000-0000-7000-8000-0000000000fd')).isNone()).toBe(true);
    expect((await world.repository.findById('not-an-id')).isNone()).toBe(true);
  });

  it('never shows a pass of another organization (ADR-0030)', async () => {
    const migration = requested();
    expectOk(await world.repository.save(migration));
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findById(migration.id)).isNone()).toBe(true);
      expect((await world.repository.findRunning(PRODUCT)).isNone()).toBe(true);
      expect((await world.repository.findLatest(PRODUCT)).isNone()).toBe(true);
    });
  });
}
