import { expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { FieldRequest, FieldRequestLog } from '../../../application/ports/field-request.log.js';

const id = (n: number): string => `00000000-0000-7000-8000-0000000${String(n).padStart(5, '0')}`;
const request = (overrides: Partial<FieldRequest> = {}): FieldRequest => ({
  id: id(1), ticketId: id(10), contactId: id(20), ruleId: id(30), fieldIds: [id(41), id(42)], requestedAt: new Date('2026-12-14T12:00:00.000Z'), expiresAt: null, ...overrides,
});

/** ADR-0145 §3: what was asked of the customer of a ticket. Run against both adapters; each test gets an empty store. */
export function fieldRequestLogContract(make: () => Promise<FieldRequestLog>): void {
  it('answers every field asked in a ticket, whatever request asked for it, and none of another ticket', async () => {
    const log = await make();
    await log.record(request());
    await log.record(request({ id: id(2), ruleId: null, fieldIds: [id(42), id(43)] }));
    await log.record(request({ id: id(3), ticketId: id(11), fieldIds: [id(44)] }));
    expect([...(await log.requestedFieldIds(id(10).toUpperCase()))].sort()).toEqual([id(41), id(42), id(43)]);
    expect([...(await log.requestedFieldIds(id(12)))]).toEqual([]);
    expect([...(await log.requestedFieldIds('not-an-id'))]).toEqual([]);
  });

  it('records a request once, however many times it is told', async () => {
    const log = await make();
    await log.record(request());
    await log.record(request({ fieldIds: [id(43)] }));
    expect([...(await log.requestedFieldIds(id(10)))].sort()).toEqual([id(41), id(42)]);
  });

  it('answers a request by its id, with until when its link works, and none for an unknown id', async () => {
    const log = await make();
    const linked = request({ expiresAt: new Date('2026-12-28T12:00:00.000Z') });
    await log.record(linked);
    await log.record(request({ id: id(2), ruleId: null }));
    expect((await log.findById(linked.id.toUpperCase())).unwrap()).toEqual(linked);
    expect((await log.findById(id(2))).unwrap()).toEqual(request({ id: id(2), ruleId: null }));
    expect((await log.findById(id(9))).isNone()).toBe(true);
    expect((await log.findById('not-an-id')).isNone()).toBe(true);
    expect((await inTenant(OTHER_TENANT_ID, () => log.findById(linked.id))).isNone()).toBe(true);
  });

  it('never answers what another organization asked', async () => {
    const log = await make();
    await inTenant(OTHER_TENANT_ID, () => log.record(request()));
    expect([...(await inTenant(TEST_TENANT_ID, () => log.requestedFieldIds(id(10))))]).toEqual([]);
  });
}
