import { ticketingEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { MAX_REFUSED_TICKETS, TicketMigration, TicketMigrationState } from '../ticket-migration.js';
import type { TicketMigrationRequest } from '../ticket-migration.js';
import { InvalidTicketMigrationError } from '../ticket-migration.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const FROM = '00000000-0000-7000-8000-0000000000c1';
const TO = '00000000-0000-7000-8000-0000000000c2';
const OTHER_FROM = '00000000-0000-7000-8000-0000000000c3';
const OTHER_TO = '00000000-0000-7000-8000-0000000000c4';
const TICKET = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const clock = new FakeClock(new Date('2026-12-11T10:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const agentCtx = (): DomainContext => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN', teamIds: [] }], platformAdmin: false } as never, correlationId: 'request-1' });
const systemCtx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'workflow-migration' }, correlationId: 'workflow-migration:pass' });
const request = (override: Partial<TicketMigrationRequest> = {}): TicketMigrationRequest => ({ productId: PRODUCT, toVersion: 3, statusMapping: [{ fromStatusId: FROM, toStatusId: TO }], ticketTotal: 250, ...override });
const aMigration = (override: Partial<TicketMigrationRequest> = {}): TicketMigration => expectOk(TicketMigration.request(request(override), agentCtx()));
const eventsOf = (migration: TicketMigration) => migration.peekEvents().map((event) => [event.type, event.payload]);

describe('TicketMigration (ADR-0142 §5: the record of a pass of tickets to the current workflow)', () => {
  describe('request', () => {
    it('starts RUNNING with no progress, from the beginning of the tickets, asked by the agent who requested it', () => {
      const migration = aMigration();
      expect(migration.toSnapshot()).toEqual({
        id: migration.id,
        version: 0,
        productId: PRODUCT,
        toVersion: 3,
        statusMapping: [{ fromStatusId: FROM, toStatusId: TO }],
        requestedBy: AGENT,
        state: TicketMigrationState.RUNNING,
        ticketTotal: 250,
        passed: 0,
        statusChanged: 0,
        refusedTotal: 0,
        refused: [],
        cursor: null,
        requestedAt: clock.now(),
        finishedAt: null,
      });
      expect(migration.isActive).toBe(true);
    });

    it('records one event with the version and the pairs of statuses by position, and nothing else, as the actor who asked', () => {
      const migration = aMigration({ statusMapping: [{ fromStatusId: FROM, toStatusId: TO }, { fromStatusId: OTHER_FROM, toStatusId: OTHER_TO }] });
      expect(eventsOf(migration)).toEqual([['ticketing.ticket-migration-requested', { migrationId: migration.id, productId: PRODUCT, to: 3, fromStatusIds: [FROM, OTHER_FROM], toStatusIds: [TO, OTHER_TO] }]]);
      expect(migration.peekEvents()[0]).toMatchObject({ aggregateType: 'TicketMigration', aggregateId: migration.id, productId: PRODUCT, actor: { type: 'AGENT', id: AGENT }, correlationId: 'request-1' });
      expect(ticketingEventSchemas['ticketing.ticket-migration-requested'].safeParse(migration.peekEvents()[0]?.payload).success).toBe(true);
    });

    it('takes an empty mapping: every status already has a way out', () => {
      expect(aMigration({ statusMapping: [] }).toSnapshot().statusMapping).toEqual([]);
    });

    it.each([
      ['a product that is no id', { productId: 'IBU' }, 'productId'],
      ['a version of zero', { toVersion: 0 }, 'toVersion'],
      ['a fractional version', { toVersion: 2.5 }, 'toVersion'],
      ['an origin that is no id', { statusMapping: [{ fromStatusId: 'Nuevo', toStatusId: TO }] }, 'statusMapping'],
      ['a destination that is no id', { statusMapping: [{ fromStatusId: FROM, toStatusId: 'x' }] }, 'statusMapping'],
      ['the same origin twice', { statusMapping: [{ fromStatusId: FROM, toStatusId: TO }, { fromStatusId: FROM, toStatusId: OTHER_TO }] }, 'statusMapping'],
      ['a negative total', { ticketTotal: -1 }, 'ticketTotal'],
    ])('refuses %s, naming the field and nothing written', (_, override, field) => {
      expect(expectErr(TicketMigration.request(request(override), agentCtx()), InvalidTicketMigrationError).field).toBe(field);
    });

    it('is asked by an agent: a service or the system holds no role in a product (golden rule 9)', () => {
      expect(expectErr(TicketMigration.request(request(), systemCtx()), InvalidTicketMigrationError).field).toBe('requestedBy');
    });
  });

  describe('recordProgress', () => {
    it('adds what a page did, keeps the position to resume from and lists the tickets that could not pass with their reason', () => {
      const migration = aMigration();
      expect(migration.recordProgress({ passed: 90, statusChanged: 12, refused: [{ ticketId: TICKET(1), reason: 'OPEN_ESCALATIONS' }], cursor: { workflowVersion: 1, ticketId: TICKET(100) } }, systemCtx())).toBe(true);
      expect(migration.recordProgress({ passed: 9, statusChanged: 0, refused: [{ ticketId: TICKET(2), reason: 'CONCURRENT_MODIFICATION' }], cursor: { workflowVersion: 2, ticketId: TICKET(7) } }, systemCtx())).toBe(true);
      expect(migration.toSnapshot()).toMatchObject({
        passed: 99,
        statusChanged: 12,
        refusedTotal: 2,
        refused: [{ ticketId: TICKET(1), reason: 'OPEN_ESCALATIONS' }, { ticketId: TICKET(2), reason: 'CONCURRENT_MODIFICATION' }],
        cursor: { workflowVersion: 2, ticketId: TICKET(7) },
        state: 'RUNNING',
      });
      expect(migration.peekEvents()).toHaveLength(1); // progress is state, not an event: only the request and the end are facts
    });

    it(`lists at most ${MAX_REFUSED_TICKETS} refused tickets and counts all of them`, () => {
      const migration = aMigration();
      const refused = Array.from({ length: MAX_REFUSED_TICKETS + 20 }, (_, n) => ({ ticketId: TICKET(n + 1), reason: 'OPEN_ESCALATIONS' as const }));
      migration.recordProgress({ passed: 0, statusChanged: 0, refused, cursor: null }, systemCtx());
      expect(migration.toSnapshot().refused).toHaveLength(MAX_REFUSED_TICKETS);
      expect(migration.toSnapshot().refused[0]?.ticketId).toBe(TICKET(1));
      expect(migration.toSnapshot().refusedTotal).toBe(MAX_REFUSED_TICKETS + 20);
    });

    it('lists a ticket once, even when two runs refuse it', () => {
      const migration = aMigration();
      migration.recordProgress({ passed: 0, statusChanged: 0, refused: [{ ticketId: TICKET(1), reason: 'OPEN_ESCALATIONS' }], cursor: null }, systemCtx());
      migration.recordProgress({ passed: 0, statusChanged: 0, refused: [{ ticketId: TICKET(1), reason: 'OPEN_ESCALATIONS' }], cursor: null }, systemCtx());
      expect(migration.toSnapshot()).toMatchObject({ refused: [{ ticketId: TICKET(1), reason: 'OPEN_ESCALATIONS' }], refusedTotal: 1 });
    });

    it('changes nothing once the pass ended', () => {
      const migration = aMigration();
      migration.complete(systemCtx());
      const before = migration.toSnapshot();
      expect(migration.recordProgress({ passed: 5, statusChanged: 1, refused: [], cursor: null }, systemCtx())).toBe(false);
      expect(migration.toSnapshot()).toEqual(before);
    });
  });

  describe('complete and supersede', () => {
    it('ends COMPLETED with one event of the version, its state and how many tickets it passed', () => {
      const migration = aMigration();
      migration.recordProgress({ passed: 7, statusChanged: 2, refused: [], cursor: null }, systemCtx());
      clock.advance({ seconds: 30 });
      expect(migration.complete(systemCtx())).toBe(true);
      expect(migration.toSnapshot()).toMatchObject({ state: 'COMPLETED', finishedAt: clock.now() });
      expect(migration.isActive).toBe(false);
      expect(eventsOf(migration)[1]).toEqual(['ticketing.ticket-migration-finished', { migrationId: migration.id, productId: PRODUCT, to: 3, status: 'COMPLETED', count: 7 }]);
      expect(ticketingEventSchemas['ticketing.ticket-migration-finished'].safeParse(migration.peekEvents()[1]?.payload).success).toBe(true);
    });

    it('ends SUPERSEDED when a newer version was published, keeping what it did', () => {
      const migration = aMigration();
      migration.recordProgress({ passed: 4, statusChanged: 0, refused: [], cursor: null }, systemCtx());
      expect(migration.supersede(systemCtx())).toBe(true);
      expect(migration.toSnapshot()).toMatchObject({ state: 'SUPERSEDED', passed: 4 });
      expect(eventsOf(migration)[1]).toEqual(['ticketing.ticket-migration-finished', { migrationId: migration.id, productId: PRODUCT, to: 3, status: 'SUPERSEDED', count: 4 }]);
    });

    it('ends once: a second end, of either kind, records nothing and changes nothing', () => {
      const migration = aMigration();
      expect(migration.complete(systemCtx())).toBe(true);
      expect(migration.complete(systemCtx())).toBe(false);
      expect(migration.supersede(systemCtx())).toBe(false);
      expect(migration.toSnapshot().state).toBe('COMPLETED');
      expect(migration.peekEvents()).toHaveLength(2);
    });
  });

  it('reloads exactly what was stored, with its version and no events recorded', () => {
    const migration = aMigration();
    migration.recordProgress({ passed: 3, statusChanged: 1, refused: [{ ticketId: TICKET(1), reason: 'STATUS_MAPPING_MISSING' }], cursor: { workflowVersion: 1, ticketId: TICKET(9) } }, systemCtx());
    const snapshot = { ...migration.toSnapshot(), version: 4 };
    const reloaded = TicketMigration.fromSnapshot(snapshot);
    expect(reloaded.toSnapshot()).toEqual(snapshot);
    expect(reloaded.peekEvents()).toEqual([]);
    expect(reloaded.version).toBe(4);
  });
});
