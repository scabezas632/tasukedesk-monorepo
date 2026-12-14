import { expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { FieldRequestLinkEntry, FieldRequestLinkStore } from '../../links/field-request-link.store.js';

const REQUEST = '00000000-0000-7000-8000-0000000000e1';
const OTHER_REQUEST = '00000000-0000-7000-8000-0000000000e2';
const entry = (overrides: Partial<FieldRequestLinkEntry> = {}): FieldRequestLinkEntry => ({
  tokenHash: 'a'.repeat(64), requestId: REQUEST, tenantId: TEST_TENANT_ID, expiresAt: new Date('2099-01-01T00:00:00.000Z'), ...overrides,
});

/** ADR-0145 §9: whose request a link is of. Run against both adapters; each test gets an empty store. */
export function fieldRequestLinkStoreContract(make: () => Promise<FieldRequestLinkStore>): void {
  it('answers the request and the organization of each link, whatever organization asks', async () => {
    const links = await make();
    await links.record(entry());
    await links.record(entry({ tokenHash: 'b'.repeat(64), requestId: OTHER_REQUEST, tenantId: OTHER_TENANT_ID }));
    expect(await links.find('a'.repeat(64))).toEqual(entry());
    expect(await links.find('b'.repeat(64))).toEqual(entry({ tokenHash: 'b'.repeat(64), requestId: OTHER_REQUEST, tenantId: OTHER_TENANT_ID }));
    expect(await links.find('c'.repeat(64))).toBeUndefined();
  });

  it('keeps the last instant of a link recorded again', async () => {
    const links = await make();
    await links.record(entry());
    await links.record(entry({ expiresAt: new Date('2099-02-01T00:00:00.000Z') }));
    expect(await links.find('a'.repeat(64))).toEqual(entry({ expiresAt: new Date('2099-02-01T00:00:00.000Z') }));
  });
}
