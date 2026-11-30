import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { STATUS_CATEGORIES } from '../../../shared/kernel/status-category.js';
import { InvalidStatusDataError, StatusArchivedError, StatusArchiveNotAllowedError, StatusNameTakenError, StatusNotFoundError } from '../status.errors.js';
import { StatusCatalog } from '../status-catalog.js';
import type { StatusCatalogSnapshot } from '../status-catalog.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
/** An id the counting fake generator never reaches: a status that is not the catalog's. */
const GHOST = 'ffffffff-ffff-7fff-8fff-ffffffffffff';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

const seeded = () => StatusCatalog.seed(PRODUCT, ctx());
const byName = (catalog: StatusCatalog, name: string) => catalog.toSnapshot().statuses.find((s) => s.name === name)!;
const eventsOf = (catalog: StatusCatalog) => catalog.peekEvents().map((e) => [e.type, e.payload]);

describe('StatusCatalog (ADR-0002, ADR-0020: custom statuses on fixed categories)', () => {
  describe('seed: what a new product starts with', () => {
    it('has the eight statuses of ADR-0020, each in its category, with the four sync roles (ADR-0035 adds REOPEN, ADR-0125 INFORMATION_REQUESTED) and Nuevo as the default', () => {
      const { catalog } = seeded();
      expect(catalog.toSnapshot().statuses.map((s) => [s.name, s.category, s.syncRole, s.archived])).toEqual([
        ['Nuevo', 'NEW', null, false],
        ['En progreso', 'OPEN', 'REOPEN', false],
        ['Pendiente de comunicar', 'OPEN', 'PENDING_COMMUNICATION', false],
        ['Esperando cliente', 'WAITING_CUSTOMER', null, false],
        ['En revisión interna', 'ON_HOLD', 'INTERNAL_REVIEW', false],
        ['Resuelto', 'SOLVED', null, false],
        ['Cerrado', 'CLOSED', null, false],
        ['Información solicitada', 'OPEN', 'INFORMATION_REQUESTED', false],
      ]);
      expect(catalog.toSnapshot().defaultNewStatusId).toBe(byName(catalog, 'Nuevo').id);
    });

    it('hands back the id of every seeded status by key, for the default workflow', () => {
      const { catalog, ids } = seeded();
      expect(Object.keys(ids).sort()).toEqual(['CLOSED', 'INFORMATION_REQUESTED', 'INTERNAL_REVIEW', 'IN_PROGRESS', 'NEW', 'PENDING_COMMUNICATION', 'SOLVED', 'WAITING_CUSTOMER']);
      expect(ids.SOLVED).toBe(byName(catalog, 'Resuelto').id);
      expect(new Set(Object.values(ids)).size).toBe(8);
    });

    it('is born with one category per status of the fixed set, so no category is ever empty', () => {
      const { catalog } = seeded();
      for (const category of STATUS_CATEGORIES) expect(catalog.toSnapshot().statuses.some((s) => s.category === category && !s.archived)).toBe(true);
    });

    it('is the catalog OF the product (same id), recording one event with ids and a count, never a name', () => {
      const { catalog } = seeded();
      expect(catalog.id).toBe(PRODUCT);
      expect(catalog.productId).toBe(PRODUCT);
      expect(eventsOf(catalog)).toEqual([['products.status-catalog-seeded', { productId: PRODUCT, count: 8 }]]);
      expect(catalog.peekEvents()[0]).toMatchObject({ aggregateType: 'StatusCatalog', aggregateId: PRODUCT, productId: PRODUCT });
    });
  });

  // `activeCategoryOf` is for workflows (a transition joins ACTIVE statuses). A ticket may still be in a status that was archived
  // after it got there, and the rules about the ticket work on its category (golden rule 5): that is `categoryOf`.
  describe('categoryOf (the category of any status of the product, archived or not)', () => {
    it('answers the category of an active status and of an archived one, and nothing for a status that is not the product\'s', () => {
      const { catalog } = seeded();
      const extra = expectOk(catalog.addStatus({ name: 'En espera de pago', category: 'WAITING_CUSTOMER' }, ctx()));
      expectOk(catalog.archiveStatus(extra, ctx()));
      expect(catalog.categoryOf(byName(catalog, 'Resuelto').id)).toBe('SOLVED');
      expect(catalog.categoryOf(extra)).toBe('WAITING_CUSTOMER');
      expect(catalog.activeCategoryOf(extra)).toBeUndefined(); // the active-only question still says no
      expect(catalog.categoryOf(GHOST)).toBeUndefined();
    });
  });

  describe('addStatus', () => {
    it('adds an active status in a fixed category, recording its id and category but not its name', () => {
      const { catalog } = seeded();
      const id = expectOk(catalog.addStatus({ name: ' Esperando proveedor ', category: 'WAITING_CUSTOMER' }, ctx()));
      expect(catalog.toSnapshot().statuses.at(-1)).toEqual({ id, name: 'Esperando proveedor', category: 'WAITING_CUSTOMER', archived: false, syncRole: null });
      expect(eventsOf(catalog).at(-1)).toEqual(['products.status-added', { productId: PRODUCT, statusId: id, statusCategory: 'WAITING_CUSTOMER' }]);
    });

    it.each([
      ['a blank name', { name: '  ', category: 'OPEN' }, 'name'],
      ['a name over 100 characters', { name: 'x'.repeat(101), category: 'OPEN' }, 'name'],
      ['a category outside the fixed set', { name: 'Triage', category: 'PENDING_TRIAGE' }, 'category'],
      ['an archived system state as a category', { name: 'Gone', category: 'DISCARDED' }, 'category'],
    ])('rejects %s', (_, input, field) => {
      const { catalog } = seeded();
      catalog.acknowledgeEvents(catalog.peekEvents());
      expect(expectErr(catalog.addStatus(input, ctx()), InvalidStatusDataError).field).toBe(field);
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('rejects a name that an active status already has, whatever its letter case, but allows the name of an archived one', () => {
      const { catalog } = seeded();
      expectErr(catalog.addStatus({ name: 'RESUELTO', category: 'SOLVED' }, ctx()), StatusNameTakenError);
      const extra = expectOk(catalog.addStatus({ name: 'Cerrado definitivo', category: 'CLOSED' }, ctx()));
      expectOk(catalog.archiveStatus(extra, ctx()));
      expectOk(catalog.addStatus({ name: 'cerrado DEFINITIVO', category: 'CLOSED' }, ctx()));
    });
  });

  describe('renameStatus (the name is data; the category and the sync role never change: golden rule 5)', () => {
    it('renames a status, keeping its category and role, and records the change without the name', () => {
      const { catalog } = seeded();
      const sync = byName(catalog, 'Pendiente de comunicar');
      catalog.acknowledgeEvents(catalog.peekEvents());
      expectOk(catalog.renameStatus(sync.id, 'Por comunicar', ctx()));
      expect(byName(catalog, 'Por comunicar')).toEqual({ ...sync, name: 'Por comunicar' });
      expect(eventsOf(catalog)).toEqual([['products.status-renamed', { productId: PRODUCT, statusId: sync.id }]]);
    });

    it('does nothing for the name it already has, and applies a change of letter case alone (it is the same status, not a clash)', () => {
      const { catalog } = seeded();
      const nuevo = byName(catalog, 'Nuevo').id;
      catalog.acknowledgeEvents(catalog.peekEvents());
      expectOk(catalog.renameStatus(nuevo, ' Nuevo ', ctx()));
      expect(catalog.peekEvents()).toEqual([]);
      expectOk(catalog.renameStatus(nuevo, 'NUEVO', ctx()));
      expect(catalog.toSnapshot().statuses[0]!.name).toBe('NUEVO');
      expect(catalog.peekEvents()).toHaveLength(1);
    });

    it('rejects an unknown status, a blank name, a name an active status has, and an archived status', () => {
      const { catalog } = seeded();
      const open = byName(catalog, 'En progreso');
      expectErr(catalog.renameStatus(GHOST, 'X', ctx()), StatusNotFoundError);
      expect(expectErr(catalog.renameStatus(open.id, ' ', ctx()), InvalidStatusDataError).field).toBe('name');
      expectErr(catalog.renameStatus(open.id, 'Resuelto', ctx()), StatusNameTakenError);
      const extra = expectOk(catalog.addStatus({ name: 'Extra', category: 'OPEN' }, ctx()));
      expectOk(catalog.archiveStatus(extra, ctx()));
      expectErr(catalog.renameStatus(extra, 'Otro', ctx()), StatusArchivedError);
    });
  });

  describe('archiveStatus (statuses are archived, never deleted)', () => {
    it('archives a status that is not needed, keeps it in the catalog and records it with its category', () => {
      const { catalog } = seeded();
      const extra = expectOk(catalog.addStatus({ name: 'Extra', category: 'OPEN' }, ctx()));
      catalog.acknowledgeEvents(catalog.peekEvents());
      expectOk(catalog.archiveStatus(extra, ctx()));
      expect(catalog.toSnapshot().statuses.find((s) => s.id === extra)).toMatchObject({ archived: true });
      expect(catalog.toSnapshot().statuses).toHaveLength(9); // nothing was removed
      expect(eventsOf(catalog)).toEqual([['products.status-archived', { productId: PRODUCT, statusId: extra, statusCategory: 'OPEN' }]]);
    });

    it('is idempotent: archiving an archived status records nothing', () => {
      const { catalog } = seeded();
      const extra = expectOk(catalog.addStatus({ name: 'Extra', category: 'OPEN' }, ctx()));
      expectOk(catalog.archiveStatus(extra, ctx()));
      catalog.acknowledgeEvents(catalog.peekEvents());
      expectOk(catalog.archiveStatus(extra, ctx()));
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('rejects an unknown status', () => {
      expectErr(seeded().catalog.archiveStatus(GHOST, ctx()), StatusNotFoundError);
    });

    it.each([
      ['the default NEW status', 'Nuevo', 'DEFAULT_NEW'],
      ['the internal review status while it holds that role', 'En revisión interna', 'SYNC_ROLE'],
      ['the pending communication status while it holds that role', 'Pendiente de comunicar', 'SYNC_ROLE'],
      ['the status a customer message reopens a solved ticket into, while it holds the REOPEN role (ADR-0035)', 'En progreso', 'SYNC_ROLE'],
      ['the status the help desk answers another team from, while it holds the INFORMATION_REQUESTED role (ADR-0125)', 'Información solicitada', 'SYNC_ROLE'],
      ['the only status of WAITING_CUSTOMER', 'Esperando cliente', 'LAST_IN_CATEGORY'],
      ['the only status of SOLVED', 'Resuelto', 'LAST_IN_CATEGORY'],
      ['the only status of CLOSED', 'Cerrado', 'LAST_IN_CATEGORY'],
    ])('refuses to archive %s, writing nothing', (_, name, reason) => {
      const { catalog } = seeded();
      const before = catalog.toSnapshot();
      catalog.acknowledgeEvents(catalog.peekEvents());
      expect(expectErr(catalog.archiveStatus(byName(catalog, name).id, ctx()), StatusArchiveNotAllowedError).reason).toBe(reason);
      expect(catalog.toSnapshot()).toEqual(before);
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('archives an extra OPEN status, but neither of the two OPEN statuses that hold a role: the sync roles keep OPEN populated', () => {
      const { catalog } = seeded();
      const extra = expectOk(catalog.addStatus({ name: 'Extra', category: 'OPEN' }, ctx()));
      expectOk(catalog.archiveStatus(extra, ctx()));
      for (const name of ['En progreso', 'Pendiente de comunicar']) expect(expectErr(catalog.archiveStatus(byName(catalog, name).id, ctx()), StatusArchiveNotAllowedError).reason).toBe('SYNC_ROLE');
    });

    it('lets a status go once another active status of its category exists', () => {
      const { catalog } = seeded();
      const waiting = byName(catalog, 'Esperando cliente');
      expectErr(catalog.archiveStatus(waiting.id, ctx()), StatusArchiveNotAllowedError);
      expectOk(catalog.addStatus({ name: 'Esperando proveedor', category: 'WAITING_CUSTOMER' }, ctx()));
      expectOk(catalog.archiveStatus(waiting.id, ctx()));
    });
  });

  describe('setDefaultNewStatus (exactly one default, active, in category NEW)', () => {
    it('moves the default to another active NEW status, recording the old and the new one, and frees the old one to be archived', () => {
      const { catalog } = seeded();
      const old = byName(catalog, 'Nuevo').id;
      const next = expectOk(catalog.addStatus({ name: 'Recibido', category: 'NEW' }, ctx()));
      catalog.acknowledgeEvents(catalog.peekEvents());
      expectOk(catalog.setDefaultNewStatus(next, ctx()));
      expect(catalog.toSnapshot().defaultNewStatusId).toBe(next);
      expect(eventsOf(catalog)).toEqual([['products.default-new-status-changed', { productId: PRODUCT, from: old, to: next }]]);
      expectOk(catalog.archiveStatus(old, ctx()));
    });

    it('does nothing when the status already is the default', () => {
      const { catalog } = seeded();
      catalog.acknowledgeEvents(catalog.peekEvents());
      expectOk(catalog.setDefaultNewStatus(byName(catalog, 'Nuevo').id, ctx()));
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('rejects an unknown status, a status of another category and an archived one', () => {
      const { catalog } = seeded();
      expectErr(catalog.setDefaultNewStatus(GHOST, ctx()), StatusNotFoundError);
      expect(expectErr(catalog.setDefaultNewStatus(byName(catalog, 'En progreso').id, ctx()), InvalidStatusDataError).field).toBe('category');
      const extra = expectOk(catalog.addStatus({ name: 'Recibido', category: 'NEW' }, ctx()));
      expectOk(catalog.archiveStatus(extra, ctx()));
      expectErr(catalog.setDefaultNewStatus(extra, ctx()), StatusArchivedError);
    });
  });

  describe('what other aggregates may ask', () => {
    // The limit is 100 characters as a person reads them: the Unicode form of an accent (one code point or two) must not change the verdict.
    it.each([
      ['exactly 100 characters', 'x'.repeat(100), true],
      ['101 characters', 'x'.repeat(101), false],
      ['100 accented letters written with combining accents (200 code units)', 'é'.repeat(100), true],
      ['101 accented letters written with combining accents', 'é'.repeat(101), false],
    ])('on adding and renaming, a name of %s is accepted: %s', (_, name, accepted) => {
      const added = seeded().catalog.addStatus({ name, category: 'OPEN' }, ctx());
      expect(added.isOk()).toBe(accepted);
      const { catalog } = seeded(); // a catalog of its own: the name added above would be taken here
      const renamed = catalog.renameStatus(byName(catalog, 'Resuelto').id, name, ctx());
      expect(renamed.isOk()).toBe(accepted);
      if (!accepted) expect(expectErr(renamed, InvalidStatusDataError).field).toBe('name');
    });

    // ADR-0035: the status a customer message reopens a SOLVED ticket into is found by its role, never by its name (golden rule 5).
    it('answers the status that holds the REOPEN role, wherever it is and whatever it is called', () => {
      const { catalog, ids } = seeded();
      expect(catalog.reopenStatusId()).toBe(ids.IN_PROGRESS);
      expect(catalog.categoryOf(catalog.reopenStatusId())).toBe('OPEN');
      expect(catalog.activeCategoryOf(catalog.reopenStatusId())).toBe('OPEN');
      expectOk(catalog.renameStatus(ids.IN_PROGRESS, 'Reabierto', ctx()));
      expect(catalog.reopenStatusId()).toBe(ids.IN_PROGRESS);
    });

    // ADR-0125 §4: the status the turn of an escalation or internal request puts a ticket in is found by its role, never by its name (golden rule 5).
    it('answers the status that holds the INFORMATION_REQUESTED role, whatever it is called', () => {
      const { catalog, ids } = seeded();
      expect(catalog.syncStatusId('INFORMATION_REQUESTED')).toBe(ids.INFORMATION_REQUESTED);
      expect(catalog.categoryOf(ids.INFORMATION_REQUESTED)).toBe('OPEN');
      expectOk(catalog.renameStatus(ids.INFORMATION_REQUESTED, 'Te preguntaron algo', ctx()));
      expect(catalog.syncStatusId('INFORMATION_REQUESTED')).toBe(ids.INFORMATION_REQUESTED);
    });

    // P18: a delivered reply puts a ticket in the product's waiting status. The catalog has no default per category except NEW, so the rule is the
    // earliest ACTIVE status of category WAITING_CUSTOMER in the catalog's order (the seeded "Esperando cliente" until it is archived).
    it('answers the earliest active WAITING_CUSTOMER status as the waiting status, whatever it is called', () => {
      const { catalog, ids } = seeded();
      expect(catalog.waitingCustomerStatusId()).toBe(ids.WAITING_CUSTOMER);
      const later = expectOk(catalog.addStatus({ name: 'Esperando datos', category: 'WAITING_CUSTOMER' }, ctx()));
      expectOk(catalog.renameStatus(ids.WAITING_CUSTOMER, 'Respondido', ctx()));
      expect(catalog.waitingCustomerStatusId()).toBe(ids.WAITING_CUSTOMER);
      expectOk(catalog.archiveStatus(ids.WAITING_CUSTOMER, ctx()));
      expect(catalog.waitingCustomerStatusId()).toBe(later);
    });

    it('answers the category of an ACTIVE status only: an archived or unknown one has none to offer a workflow', () => {
      const { catalog } = seeded();
      const extra = expectOk(catalog.addStatus({ name: 'Extra', category: 'OPEN' }, ctx()));
      expect(catalog.activeCategoryOf(extra)).toBe('OPEN');
      expectOk(catalog.archiveStatus(extra, ctx()));
      expect(catalog.activeCategoryOf(extra)).toBeUndefined();
      expect(catalog.activeCategoryOf(GHOST)).toBeUndefined();
    });

    // A stored catalog that breaks its own rules is corruption (a bad write, a manual edit), never a business outcome:
    // loading it throws instead of handing the use cases an aggregate whose invariants no longer hold.
    it.each([
      ['no statuses at all', (s: StatusCatalogSnapshot) => ({ ...s, statuses: [] })],
      ['a default NEW status that does not exist', (s: StatusCatalogSnapshot) => ({ ...s, defaultNewStatusId: GHOST })],
      ['a default NEW status that is archived', (s: StatusCatalogSnapshot) => ({ ...s, statuses: s.statuses.map((x) => (x.id === s.defaultNewStatusId ? { ...x, archived: true } : x)) })],
      ['a default NEW status of another category', (s: StatusCatalogSnapshot) => ({ ...s, defaultNewStatusId: s.statuses.find((x) => x.category === 'OPEN')!.id })],
      ['the same status id twice', (s: StatusCatalogSnapshot) => ({ ...s, statuses: [...s.statuses, { ...s.statuses[1]! }] })],
      ['a category outside the fixed set', (s: StatusCatalogSnapshot) => ({ ...s, statuses: [...s.statuses, { ...s.statuses[1]!, id: GHOST, name: 'X', category: 'DISCARDED' as never }] })],
      ['a category left without an active status', (s: StatusCatalogSnapshot) => ({ ...s, statuses: s.statuses.map((x) => (x.category === 'SOLVED' ? { ...x, archived: true } : x)) })],
      ['two holders of one sync role', (s: StatusCatalogSnapshot) => ({ ...s, statuses: s.statuses.map((x) => (x.name === 'Resuelto' ? { ...x, syncRole: 'INTERNAL_REVIEW' as const } : x)) })],
      ['a sync role nobody holds', (s: StatusCatalogSnapshot) => ({ ...s, statuses: s.statuses.map((x) => (x.syncRole === 'PENDING_COMMUNICATION' ? { ...x, syncRole: null } : x)) })],
      ['a sync role held by an archived status', (s: StatusCatalogSnapshot) => ({ ...s, statuses: s.statuses.map((x) => (x.syncRole === 'INTERNAL_REVIEW' ? { ...x, archived: true } : x)) })],
      ['no INFORMATION_REQUESTED status (a catalog the ADR-0125 migration did not reach)', (s: StatusCatalogSnapshot) => ({ ...s, statuses: s.statuses.filter((x) => x.syncRole !== 'INFORMATION_REQUESTED') })],
      ['no status to reopen into (a catalog from before ADR-0035: there is no backfill)', (s: StatusCatalogSnapshot) => ({ ...s, statuses: s.statuses.map((x) => (x.syncRole === 'REOPEN' ? { ...x, syncRole: null } : x)) })],
      ['a reopen status that is not in category OPEN (a reopened ticket is OPEN)', (s: StatusCatalogSnapshot) => ({ ...s, statuses: s.statuses.map((x) => (x.syncRole === 'REOPEN' ? { ...x, syncRole: null } : x.name === 'Esperando cliente' ? { ...x, syncRole: 'REOPEN' as const } : x)) })],
    ])('refuses to load a snapshot with %s', (_, corrupt) => {
      const { catalog } = seeded();
      expect(() => StatusCatalog.fromSnapshot(corrupt({ ...catalog.toSnapshot(), version: 2 }))).toThrow(/breaks its invariants/);
    });

    it('round-trips through a snapshot and does not share state with it', () => {
      const { catalog } = seeded();
      const snapshot = { ...catalog.toSnapshot(), version: 4 };
      const copy = StatusCatalog.fromSnapshot(snapshot);
      expect(copy.toSnapshot()).toEqual(snapshot);
      snapshot.statuses[0]!.name = 'tampered';
      expect(copy.toSnapshot().statuses[0]!.name).toBe('Nuevo');
      expect(copy.peekEvents()).toEqual([]);
    });
  });
});
