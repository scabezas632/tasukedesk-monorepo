import type { TenancyConfig } from '../../shared/infrastructure/tenancy/tenancy.config.js';
import { panelOriginOf, TenancyMode } from '../../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { TenantRepository } from '../../tenancy/domain/tenant.repository.js';
import type { LinearPanelLinks } from '../application/ports/linear-ticket-source.js';

export interface ConfiguredLinearPanelLinksDeps {
  readonly tenancy: Pick<TenancyConfig, 'mode' | 'panelBaseUrl'>;
  /** Single mode: the installation's `PUBLIC_URL` (`linear.config.ts`). */
  readonly panelUrl: string | undefined;
  readonly tenants: Pick<TenantRepository, 'findById'>;
}

/**
 * The panel's address of a ticket, as the Slack Home and the MCP tools link it (ADR-0074 §2, ADR-0077 §2): `/inbox/<ticket>` with `?product=<id>`, so it
 * opens in the ticket's product. In single mode on `PUBLIC_URL`; in hosted mode on the organization's own panel subdomain of `PANEL_BASE_URL` (F82), from
 * its slug, never from a request. `undefined` without either: the issue then goes without a link.
 */
export class ConfiguredLinearPanelLinks implements LinearPanelLinks {
  constructor(private readonly deps: ConfiguredLinearPanelLinksDeps) {}

  async ticketUrl(tenantId: TenantId, ticketId: string, productId: string): Promise<string | undefined> {
    const origin = await this.originOf(tenantId);
    return origin === undefined ? undefined : `${origin}/inbox/${encodeURIComponent(ticketId)}?${new URLSearchParams([['product', productId]]).toString()}`;
  }

  private async originOf(tenantId: TenantId): Promise<string | undefined> {
    const { tenancy, panelUrl, tenants } = this.deps;
    if (tenancy.mode !== TenancyMode.HOSTED) return panelUrl;
    if (tenancy.panelBaseUrl === undefined) return undefined;
    const tenant = await tenants.findById(tenantId);
    return tenant.isSome() ? panelOriginOf(tenancy.panelBaseUrl, tenant.unwrap().slug) : undefined;
  }
}
