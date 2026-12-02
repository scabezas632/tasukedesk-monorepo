import { identityEventSchemas, installationEventSchemas, MCP_OAUTH_CLIENT_IDS } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { McpGrantRevocationReason } from '../../domain/mcp-grant.js';
import type { McpGrantRepository } from '../../domain/mcp-grant.repository.js';

const CLIENTS_CONFIGURED = 'installation.mcp-clients-configured';
const PROVIDER_DISABLED = 'identity.identity-provider-disabled';
const PROVIDER_DELETED = 'identity.identity-provider-deleted';

/**
 * ADR-0103 §6, ADR-0132 §1: disabling a client in `mcpClients` revokes its grants.
 * That covers every OAuth client of the list: all but Slackbot, which has no grant (its identity comes from Slack, ADR-0103 §7).
 * The guard already refuses the next call; this ends the grants for good, with their events.
 * Revoking only unrevoked grants makes a redelivery a no-op (the inbox already dedupes by event id). A conflict throws, so the dispatcher retries.
 */
export class McpClientsConfiguredGrantRevocation implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'mcp-grants-client-disabled';
  readonly eventTypes = [CLIENTS_CONFIGURED] as const;

  constructor(
    private readonly grants: McpGrantRepository,
    private readonly contexts: DomainContextFactory,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    const payload = installationEventSchemas[CLIENTS_CONFIGURED].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${CLIENTS_CONFIGURED} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const enabled = new Set<string>(payload.data.clients.map((entry) => entry.client));
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: 'mcp-client-disabled' }, correlationId: event.correlationId, causationId: event.id });
    for (const mcpClient of MCP_OAUTH_CLIENT_IDS.filter((client) => !enabled.has(client))) {
      const revoked = await this.grants.revokeUnrevoked({ mcpClient }, McpGrantRevocationReason.CLIENT_DISABLED, ctx);
      if (revoked.isErr()) throw revoked.unwrapErr();
    }
  }
}

/** ADR-0046 §12, ADR-0103 §3: disabling or deleting an identity provider revokes the MCP grants authorized with it, like the panel sessions opened through it. */
export class IdentityProviderGrantRevocation implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'mcp-grants-provider-disabled';
  readonly eventTypes = [PROVIDER_DISABLED, PROVIDER_DELETED] as const;

  constructor(
    private readonly grants: McpGrantRepository,
    private readonly contexts: DomainContextFactory,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    const type = event.type === PROVIDER_DELETED ? PROVIDER_DELETED : PROVIDER_DISABLED;
    const payload = identityEventSchemas[type].safeParse(event.payload);
    if (!payload.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD');
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: 'identity-provider-disabled' }, correlationId: event.correlationId, causationId: event.id });
    const revoked = await this.grants.revokeUnrevoked({ provider: payload.data.slug }, McpGrantRevocationReason.PROVIDER_DISABLED, ctx);
    if (revoked.isErr()) throw revoked.unwrapErr();
  }
}
