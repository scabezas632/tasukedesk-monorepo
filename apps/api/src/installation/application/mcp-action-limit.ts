import { DEFAULT_MCP_ACTION_LIMIT_PER_HOUR, MAX_MCP_ACTION_LIMIT_PER_HOUR, MIN_MCP_ACTION_LIMIT_PER_HOUR } from '@tasuke/contracts';
import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidMcpActionLimitError } from '../domain/mcp-clients.errors.js';
import type { McpActionLimitSettings } from './ports/integration-settings.js';

export const MCP_ACTION_LIMIT_CONFIGURED = 'installation.mcp-action-limit-configured';

/** What the panel shows of the limit: the modifications per agent per hour and when it last changed (`null`: never set, so the default). Never who changed it: the audit trail keeps that. */
export interface McpActionLimitView {
  readonly perHour: number;
  readonly updatedAt: Date | null;
}

/** Read like the MCP clients it sits next to (ADR-0103 §6): the organization's administrator, and a PRODUCT_ADMIN of any product, who never changes it. */
const mayRead = (actor: ActorRef): boolean => isTenantAdmin(actor) || (actor.type === 'AGENT' && actor.memberships.some((membership) => hasAtLeast(membership.role, 'PRODUCT_ADMIN')));

const isValidLimit = (value: number): boolean => Number.isInteger(value) && value >= MIN_MCP_ACTION_LIMIT_PER_HOUR && value <= MAX_MCP_ACTION_LIMIT_PER_HOUR;

async function viewOf(settings: McpActionLimitSettings): Promise<McpActionLimitView> {
  const setting = await settings.mcpActionLimit();
  return setting === undefined ? { perHour: DEFAULT_MCP_ACTION_LIMIT_PER_HOUR, updatedAt: null } : { perHour: setting.value, updatedAt: setting.updatedAt };
}

/** ADR-0156 §10: the maximum of modifications per agent per hour that MCP clients may make together, 60 while the organization never set it. */
export class GetMcpActionLimit {
  constructor(private readonly settings: McpActionLimitSettings) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<McpActionLimitView, InsufficientRoleError>> {
    if (!mayRead(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(this.settings));
  }
}

export interface ConfigureMcpActionLimitCommand {
  readonly actor: ActorRef;
  readonly perHour: number;
  readonly correlationId?: string;
}

export type ConfigureMcpActionLimitError = InsufficientRoleError | InvalidMcpActionLimitError;

/**
 * ADR-0156 §10: a TENANT_ADMIN sets the maximum of modifications per agent per hour (a whole number from 1 to 500). The organization answers for what leaves in the
 * agents' name, so nobody else decides it (golden rule 9, here). A real change is kept with its instant and author and recorded
 * (`installation.mcp-action-limit-configured`, `{ perHour }`) in one unit of work; the same value changes and records nothing. The role is checked before the value.
 */
export class ConfigureMcpActionLimit {
  constructor(
    private readonly settings: McpActionLimitSettings,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureMcpActionLimitCommand): Promise<Result<McpActionLimitView, ConfigureMcpActionLimitError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    if (!isValidLimit(command.perHour)) return Err(new InvalidMcpActionLimitError());
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<McpActionLimitView, ConfigureMcpActionLimitError>> => {
      const current = await viewOf(this.settings);
      if (current.perHour === command.perHour && current.updatedAt !== null) return Ok(current);
      // A limit never set reads as the default, but setting the default itself is a real change: it is kept, so the organization's choice is visible.
      await this.settings.configureMcpActionLimit(command.perHour, ctx.now, actor.agentId);
      await this.events.record([eventOf(MCP_ACTION_LIMIT_CONFIGURED, { type: 'IntegrationSettings', id: ctx.tenantId, productId: null }, { perHour: command.perHour }, ctx)]);
      return Ok({ perHour: command.perHour, updatedAt: ctx.now });
    });
  }
}

/**
 * ADR-0156 §10: the limit as the MCP side reads it on every modification (never cached: a change applies from the next call; modifications already counted this hour keep
 * counting). No actor: the rate limiter that asks it decides nothing about who.
 */
export class McpActionLimitSetting {
  constructor(private readonly settings: Pick<McpActionLimitSettings, 'mcpActionLimit'>) {}

  async perHour(): Promise<number> {
    return (await this.settings.mcpActionLimit())?.value ?? DEFAULT_MCP_ACTION_LIMIT_PER_HOUR;
  }
}
