import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { TenancyMode } from '../../../shared/infrastructure/tenancy/tenancy.config.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { Tenant, TenantStatus } from '../../../tenancy/domain/tenant.js';
import { ConfiguredLinearPanelLinks } from '../linear-panel-links.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const ACME = '00000000-0000-7000-8000-00000000ac01' as TenantId;
const UNKNOWN = '00000000-0000-7000-8000-00000000ac02' as TenantId;
const path = `/inbox/${TICKET}?product=${PRODUCT}`;

const tenants = {
  findById: (id: TenantId) =>
    Promise.resolve(id === ACME ? Some(Tenant.fromSnapshot({ id: ACME, version: 1, slug: 'Acme', name: 'Acme', status: TenantStatus.ACTIVE, location: { kind: 'SHARED' } })) : None),
};

/** ADR-0124 §2 with ADR-0074 §2: the panel link an issue carries, from the configuration and the organization's slug, never from a request. */
describe('ConfiguredLinearPanelLinks', () => {
  it("links the installation's PUBLIC_URL in single mode", async () => {
    const links = new ConfiguredLinearPanelLinks({ tenancy: { mode: TenancyMode.SINGLE }, panelUrl: 'https://desk.example.com', tenants });

    expect(await links.ticketUrl(TEST_TENANT_ID, TICKET, PRODUCT)).toBe(`https://desk.example.com${path}`);
  });

  it("links the organization's own panel subdomain of PANEL_BASE_URL in hosted mode, from its slug, ignoring PUBLIC_URL", async () => {
    const links = new ConfiguredLinearPanelLinks({ tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' }, panelUrl: 'https://other.example.com', tenants });

    expect(await links.ticketUrl(ACME, TICKET, PRODUCT)).toBe(`https://acme.desk.example.com${path}`);
  });

  it('gives no link in hosted mode without PANEL_BASE_URL, or for an organization it cannot find, rather than another one', async () => {
    const withoutBase = new ConfiguredLinearPanelLinks({ tenancy: { mode: TenancyMode.HOSTED }, panelUrl: 'https://desk.example.com', tenants });
    const hosted = new ConfiguredLinearPanelLinks({ tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' }, panelUrl: undefined, tenants });

    expect(await withoutBase.ticketUrl(ACME, TICKET, PRODUCT)).toBeUndefined();
    expect(await hosted.ticketUrl(UNKNOWN, TICKET, PRODUCT)).toBeUndefined();
  });

  it('gives no link in single mode without PUBLIC_URL', async () => {
    const links = new ConfiguredLinearPanelLinks({ tenancy: { mode: TenancyMode.SINGLE }, panelUrl: undefined, tenants });

    expect(await links.ticketUrl(TEST_TENANT_ID, TICKET, PRODUCT)).toBeUndefined();
  });
});
