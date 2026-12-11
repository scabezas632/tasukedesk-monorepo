import type { TenantRepository } from '../../../tenancy/domain/tenant.repository.js';
import type { TenantId } from '../../kernel/tenant-id.js';
import type { TenancyConfig } from './tenancy.config.js';
import { panelOriginOf, TenancyMode } from './tenancy.config.js';

export interface PanelOriginsDeps {
  readonly tenancy: Pick<TenancyConfig, 'mode' | 'panelBaseUrl'>;
  /** Single mode: the installation's `PUBLIC_URL` (ADR-0052). */
  readonly panelUrl: string | undefined;
  readonly tenants: Pick<TenantRepository, 'findById'>;
}

/**
 * The origin an organization's panel is served from: in single mode `PUBLIC_URL`; in hosted mode the organization's own subdomain of `PANEL_BASE_URL` (F82), from its
 * slug, never from a request. `undefined` without either, or for an organization that does not exist.
 */
export class PanelOrigins {
  constructor(private readonly deps: PanelOriginsDeps) {}

  async originOf(tenantId: TenantId): Promise<string | undefined> {
    const { tenancy, panelUrl, tenants } = this.deps;
    if (tenancy.mode !== TenancyMode.HOSTED) return panelUrl;
    if (tenancy.panelBaseUrl === undefined) return undefined;
    const tenant = await tenants.findById(tenantId);
    return tenant.isSome() ? panelOriginOf(tenancy.panelBaseUrl, tenant.unwrap().slug) : undefined;
  }
}
