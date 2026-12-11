import { PanelOrigins } from '../../shared/infrastructure/tenancy/panel-origins.js';
import type { TenancyConfig } from '../../shared/infrastructure/tenancy/tenancy.config.js';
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
  private readonly origins: PanelOrigins;

  constructor(deps: ConfiguredLinearPanelLinksDeps) {
    this.origins = new PanelOrigins(deps);
  }

  async ticketUrl(tenantId: TenantId, ticketId: string, productId: string): Promise<string | undefined> {
    const origin = await this.origins.originOf(tenantId);
    return origin === undefined ? undefined : `${origin}/inbox/${encodeURIComponent(ticketId)}?${new URLSearchParams([['product', productId]]).toString()}`;
  }
}
