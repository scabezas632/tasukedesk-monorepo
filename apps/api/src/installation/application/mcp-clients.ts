import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { McpActionNotOfferedError, McpReplyNotOfferedError } from '../domain/mcp-clients.errors.js';
import { SlackNotConnectedError, SlackSigningSecretMissingError } from '../../slack/domain/slack.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalMcpClients, mcpClientCatalog, mcpClientUnavailableReason, sameMcpClients } from './mcp-client.js';
import type { McpClientEntry, McpClientEntryInput, McpClientId, McpClientStanding, SlackStanding } from './mcp-client.js';
import { mcpActionsOn } from '../../shared/kernel/mcp-actions.js';
import type { McpAction } from '../../shared/kernel/mcp-actions.js';
import { NO_MCP_CONTENT, mcpContentOf } from '../../shared/kernel/mcp-content.js';
import type { McpContentFlags } from '../../shared/kernel/mcp-content.js';
import type { IntegrationSettings } from './ports/integration-settings.js';
import type { SlackConnection } from './ports/slack-connection.js';

export const MCP_CLIENTS_CONFIGURED = 'installation.mcp-clients-configured';

/**
 * What the panel shows of the setting: the enabled clients, when the list last changed (`null`: never set, so none) and where every known client stands
 * (`catalog`). Never who changed it: the audit trail keeps that.
 */
export interface McpClientsView {
  readonly clients: readonly McpClientEntry[];
  readonly updatedAt: Date | null;
  readonly catalog: readonly McpClientStanding[];
}

/**
 * Who reads the list: the ADRs (ADR-0103 §6, ADR-0077 §8) say only who changes it, so it is read like the setting it sits next to (ADR-0070 §5): the
 * organization's administrator and a PRODUCT_ADMIN of any product, who never changes it.
 */
const mayRead = (actor: ActorRef): boolean => isTenantAdmin(actor) || (actor.type === 'AGENT' && actor.memberships.some((membership) => hasAtLeast(membership.role, 'PRODUCT_ADMIN')));

async function viewOf(settings: IntegrationSettings, slack: SlackStanding): Promise<McpClientsView> {
  const setting = await settings.mcpClients();
  const clients = setting === undefined ? [] : canonicalMcpClients(setting.clients);
  return { clients, updatedAt: setting?.updatedAt ?? null, catalog: mcpClientCatalog(clients, slack) };
}

/** What the Slack app offers now, read once per request. */
async function slackStandingOf(slack: SlackConnection): Promise<SlackStanding> {
  const [connected, signingSecretSaved] = await Promise.all([slack.isConnected(), slack.hasSigningSecret()]);
  return { connected, signingSecretSaved };
}

/** ADR-0103 §6: the MCP clients the organization enabled, none while it was never set. */
export class GetMcpClients {
  constructor(
    private readonly settings: IntegrationSettings,
    private readonly slack: SlackConnection,
  ) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<McpClientsView, InsufficientRoleError>> {
    if (!mayRead(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(this.settings, await slackStandingOf(this.slack)));
  }
}

export type ConfigureMcpClientsError = InsufficientRoleError | McpReplyNotOfferedError | McpActionNotOfferedError | SlackNotConnectedError | SlackSigningSecretMissingError;

export interface ConfigureMcpClientsCommand {
  readonly actor: ActorRef;
  /** The whole list after the change, each client with its content permissions (a kind left out is off); a client named twice counts once (its first entry). */
  readonly clients: readonly McpClientEntryInput[];
  readonly correlationId?: string;
}

/**
 * ADR-0103 §6: a TENANT_ADMIN sets which MCP clients the organization enables, and for each one which kinds of ticket content it may receive (ADR-0104 §7;
 * each one is data leaving to a third party, so a product administrator never decides it: golden rule 9, here), and whether it may reply to tickets as the agent
 * (ADR-0153 §5, refused for Slackbot with `McpReplyNotOfferedError`) and which of the four action groups of ADR-0156 §8 it may take (refused for Slackbot with `McpActionNotOfferedError`). A real change (a client or a flag) is kept with its
 * instant and author and recorded for the audit trail (`installation.mcp-clients-configured`, `{ clients }` with the five flags and the five actions of each), in one unit of work; setting the list it already has changes and records nothing. Without Slack connected there is no Slackbot (ADR-0077 §8,
 * scoped to Slackbot by ADR-0103 §6), nor without the signing secret of its app (ADR-0077 §5): ENABLING it is refused then, after the role is checked, Slack
 * first and the secret second; keeping it enabled (what it needs went away later) or disabling it is always allowed, so an administrator can always cut the
 * data that leaves.
 */
export class ConfigureMcpClients {
  constructor(
    private readonly settings: IntegrationSettings,
    private readonly slack: SlackConnection,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureMcpClientsCommand): Promise<Result<McpClientsView, ConfigureMcpClientsError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const clients = canonicalMcpClients(command.clients);
    // ADR-0153 §6, ADR-0156 §9: Slackbot's MCP never lists or runs the action tools, so its entry never carries their permissions (the panel does not offer them either).
    const slackbot = clients.find((entry) => entry.client === 'slackbot');
    if (slackbot?.reply === true) return Err(new McpReplyNotOfferedError('slackbot'));
    const offered = slackbot === undefined ? undefined : mcpActionsOn(slackbot)[0];
    if (offered !== undefined) return Err(new McpActionNotOfferedError('slackbot', offered));
    // ADR-0157 §1: attachments are offered to OAuth clients only too (the MCP of Slackbot has no `get_attachment`), refused with the same error as the actions.
    if (slackbot?.attachments === true) return Err(new McpActionNotOfferedError('slackbot', 'attachments'));
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    const slack = await slackStandingOf(this.slack);
    return this.unitOfWork.run(async (): Promise<Result<McpClientsView, ConfigureMcpClientsError>> => {
      const current = await viewOf(this.settings, slack);
      if (sameMcpClients(current.clients, clients)) return Ok(current);
      const enabling = clients.filter((entry) => !current.clients.some((kept) => kept.client === entry.client));
      const reasons = enabling.map((entry) => mcpClientUnavailableReason(entry.client, slack));
      if (reasons.includes('SLACK_NOT_CONNECTED')) return Err(new SlackNotConnectedError());
      if (reasons.includes('SLACK_SIGNING_SECRET_MISSING')) return Err(new SlackSigningSecretMissingError());
      await this.settings.configureMcpClients(clients, ctx.now, actor.agentId);
      await this.events.record([eventOf(MCP_CLIENTS_CONFIGURED, { type: 'IntegrationSettings', id: ctx.tenantId, productId: null }, { clients: clients.map((entry) => ({ ...entry })) }, ctx)]);
      return Ok({ clients, updatedAt: ctx.now, catalog: mcpClientCatalog(clients, slack) });
    });
  }
}

/**
 * ADR-0103 §3 and §6: whether the organization in context enables a client now, for the gate of that client, which asks on every call (disabling a client
 * cuts its next call). Not an actor's read of the setting: a gate is no actor, and the answer carries no data of the setting.
 */
export class McpClientSwitch {
  constructor(private readonly settings: Pick<IntegrationSettings, 'mcpClients'>) {}

  async isEnabled(client: McpClientId): Promise<boolean> {
    return (await this.settings.mcpClients())?.clients.some((entry) => entry.client === client) === true;
  }

  /**
   * ADR-0104 §7: the kinds of ticket content the organization allows a client to receive now (the first key of each kind; the product's switch is the second),
   * none while the client is not enabled. Asked on every call, like `isEnabled`: withdrawing a permission cuts the next call.
   */
  async contentAllowed(client: McpClientId): Promise<McpContentFlags> {
    const found = (await this.settings.mcpClients())?.clients.find((entry) => entry.client === client);
    if (found === undefined) return NO_MCP_CONTENT;
    // ADR-0157 §1: whatever a stored entry of Slackbot says, it never receives attachments (the answer may land in a Slack channel).
    return found.client === 'slackbot' ? { ...mcpContentOf(found), attachments: false } : mcpContentOf(found);
  }

  /**
   * ADR-0153 §5, ADR-0156 §8: whether the organization allows a client to take an action as the agent now (the client key of the action; the product's switch is
   * the second), false while the client is not enabled or its entry does not say it, and always for Slackbot (ADR-0153 §6, ADR-0156 §9). Asked on every call:
   * withdrawing it cuts the next call.
   */
  async actionAllowed(client: McpClientId, action: McpAction): Promise<boolean> {
    if (client === 'slackbot') return false;
    return (await this.settings.mcpClients())?.clients.find((entry) => entry.client === client)?.[action] === true;
  }

  /** ADR-0153 §5: whether the organization allows a client to reply to tickets as the agent now (`actionAllowed` for `reply`). */
  async replyAllowed(client: McpClientId): Promise<boolean> {
    return this.actionAllowed(client, 'reply');
  }
}
