import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryStatusCatalogRepository } from '../../../../../test/in-memory/in-memory-status-catalog.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ProductSlaReader } from '../../../../products/application/ports/product-sla.reader.js';
import { StatusCatalog } from '../../../../products/domain/status-catalog.js';
import { BusinessCalendar } from '../../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import { ProductCalendarReaderOverSla } from '../product-calendar.reader.js';
import { ProductsStatusNamesReader } from '../status-names.reader.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const GHOST = 'ffffffff-ffff-7fff-8fff-ffffffffffff';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

describe('ProductsStatusNamesReader (ADR-0114 §6: the names of the statuses of a product, archived included)', () => {
  it('answers the current name of every status by id, archived ones too, and nothing for a product with no catalog', async () => {
    const catalogs = new InMemoryStatusCatalogRepository();
    const { catalog, ids } = StatusCatalog.seed(PRODUCT, ctx());
    const extra = expectOk(catalog.addStatus({ name: 'Extra', category: 'ON_HOLD' }, ctx()));
    expectOk(catalog.archiveStatus(extra, ctx()));
    expectOk(await catalogs.save(catalog));
    const reader = new ProductsStatusNamesReader(catalogs);
    const names = await reader.namesOf(PRODUCT);
    expect(names.get(ids.CLOSED)).toBe('Cerrado');
    expect(names.get(extra)).toBe('Extra');
    expect((await reader.namesOf(GHOST)).size).toBe(0);
  });
});

describe('ProductCalendarReaderOverSla (ADR-0114 decision 13: the product calendar whatever its SLA says)', () => {
  const calendar = expectOk(BusinessCalendar.defaultIn('America/Santiago'));
  const sla = (enabled: boolean): ProductSlaReader => ({
    slaOf: (productId) => Promise.resolve(productId === PRODUCT ? Some({ productId, enabled, calendar } as never) : None),
  });

  it.each([true, false])('answers the calendar of the product with its SLA enabled = %s', async (enabled) => {
    expect((await new ProductCalendarReaderOverSla(sla(enabled)).calendarOf(PRODUCT)).unwrap()).toBe(calendar);
  });

  it('answers None for a product that does not exist', async () => {
    expect((await new ProductCalendarReaderOverSla(sla(true)).calendarOf(GHOST)).isNone()).toBe(true);
  });
});
