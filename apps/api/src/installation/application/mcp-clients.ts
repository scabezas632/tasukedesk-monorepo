import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalMcpClients, sameMcpClients } from './mcp-client.js';
import type { McpClientEntry } from './mcp-client.js';
import type { IntegrationSettings } from './ports/integration-settings.js';

export const MCP_CLIENTS_CONFIGURED = 'installation.mcp-clients-configured';

/** What the panel shows of the setting: the enabled clients and when the list last changed (`null`: never set, so none). Never who changed it: the audit trail keeps that. */
export interface McpClientsView {
  readonly clients: readonly McpClientEntry[];
  readonly updatedAt: Date | null;
}

/**
 * Who reads the list: the ADRs (ADR-0103 §6, ADR-0077 §8) say only who changes it, so it is read like the setting it sits next to (ADR-0070 §5): the
 * organization's administrator and a PRODUCT_ADMIN of any product, who never changes it.
 */
const mayRead = (actor: ActorRef): boolean => isTenantAdmin(actor) || (actor.type === 'AGENT' && actor.memberships.some((membership) => hasAtLeast(membership.role, 'PRODUCT_ADMIN')));

async function viewOf(settings: IntegrationSettings): Promise<McpClientsView> {
  const setting = await settings.mcpClients();
  return setting === undefined ? { clients: [], updatedAt: null } : { clients: canonicalMcpClients(setting.clients), updatedAt: setting.updatedAt };
}

/** ADR-0103 §6: the MCP clients the organization enabled, none while it was never set. */
export class GetMcpClients {
  constructor(private readonly settings: IntegrationSettings) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<McpClientsView, InsufficientRoleError>> {
    if (!mayRead(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(this.settings));
  }
}

export interface ConfigureMcpClientsCommand {
  readonly actor: ActorRef;
  /** The whole list after the change; a client named twice counts once. */
  readonly clients: readonly McpClientEntry[];
  readonly correlationId?: string;
}

/**
 * ADR-0103 §6: a TENANT_ADMIN sets which MCP clients the organization enables (each one is data leaving to a third party, so a product administrator never
 * decides it: golden rule 9, here). A real change is kept with its instant and author and recorded for the audit trail (`installation.mcp-clients-configured`,
 * `{ clients }`), in one unit of work; setting the list it already has changes and records nothing.
 */
export class ConfigureMcpClients {
  constructor(
    private readonly settings: IntegrationSettings,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureMcpClientsCommand): Promise<Result<McpClientsView, InsufficientRoleError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const clients = canonicalMcpClients(command.clients);
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<McpClientsView, InsufficientRoleError>> => {
      const current = await viewOf(this.settings);
      if (sameMcpClients(current.clients, clients)) return Ok(current);
      await this.settings.configureMcpClients(clients, ctx.now, actor.agentId);
      await this.events.record([eventOf(MCP_CLIENTS_CONFIGURED, { type: 'IntegrationSettings', id: ctx.tenantId, productId: null }, { clients: clients.map((entry) => ({ client: entry.client })) }, ctx)]);
      return Ok({ clients, updatedAt: ctx.now });
    });
  }
}
