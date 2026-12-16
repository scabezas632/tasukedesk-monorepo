import { DEFAULT_MCP_REPLY_LIMIT_PER_HOUR, MAX_MCP_REPLY_LIMIT_PER_HOUR, MIN_MCP_REPLY_LIMIT_PER_HOUR } from '@tasuke/contracts';
import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidMcpReplyLimitError } from '../domain/mcp-clients.errors.js';
import type { IntegrationSettings } from './ports/integration-settings.js';

export const MCP_REPLY_LIMIT_CONFIGURED = 'installation.mcp-reply-limit-configured';

/** What the panel shows of the limit: the replies per agent per hour and when it last changed (`null`: never set, so the default). Never who changed it: the audit trail keeps that. */
export interface McpReplyLimitView {
  readonly perHour: number;
  readonly updatedAt: Date | null;
}

/** Read like the MCP clients it sits next to (ADR-0103 §6): the organization's administrator, and a PRODUCT_ADMIN of any product, who never changes it. */
const mayRead = (actor: ActorRef): boolean => isTenantAdmin(actor) || (actor.type === 'AGENT' && actor.memberships.some((membership) => hasAtLeast(membership.role, 'PRODUCT_ADMIN')));

const isValidLimit = (value: number): boolean => Number.isInteger(value) && value >= MIN_MCP_REPLY_LIMIT_PER_HOUR && value <= MAX_MCP_REPLY_LIMIT_PER_HOUR;

async function viewOf(settings: IntegrationSettings): Promise<McpReplyLimitView> {
  const setting = await settings.mcpReplyLimit();
  return setting === undefined ? { perHour: DEFAULT_MCP_REPLY_LIMIT_PER_HOUR, updatedAt: null } : { perHour: setting.value, updatedAt: setting.updatedAt };
}

/** ADR-0153 §7: the maximum of replies per agent per hour that MCP clients may send together, 20 while the organization never set it. */
export class GetMcpReplyLimit {
  constructor(private readonly settings: IntegrationSettings) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<McpReplyLimitView, InsufficientRoleError>> {
    if (!mayRead(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(this.settings));
  }
}

export interface ConfigureMcpReplyLimitCommand {
  readonly actor: ActorRef;
  readonly perHour: number;
  readonly correlationId?: string;
}

export type ConfigureMcpReplyLimitError = InsufficientRoleError | InvalidMcpReplyLimitError;

/**
 * ADR-0153 §7: a TENANT_ADMIN sets the maximum of replies per agent per hour (a whole number from 1 to 100). The organization answers for what leaves in the
 * agents' name, so nobody else decides it (golden rule 9, here). A real change is kept with its instant and author and recorded
 * (`installation.mcp-reply-limit-configured`, `{ perHour }`) in one unit of work; the same value changes and records nothing. The role is checked before the value.
 */
export class ConfigureMcpReplyLimit {
  constructor(
    private readonly settings: IntegrationSettings,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureMcpReplyLimitCommand): Promise<Result<McpReplyLimitView, ConfigureMcpReplyLimitError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    if (!isValidLimit(command.perHour)) return Err(new InvalidMcpReplyLimitError());
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<McpReplyLimitView, ConfigureMcpReplyLimitError>> => {
      const current = await viewOf(this.settings);
      if (current.perHour === command.perHour && current.updatedAt !== null) return Ok(current);
      // A limit never set reads as the default, but setting the default itself is a real change: it is kept, so the organization's choice is visible.
      await this.settings.configureMcpReplyLimit(command.perHour, ctx.now, actor.agentId);
      await this.events.record([eventOf(MCP_REPLY_LIMIT_CONFIGURED, { type: 'IntegrationSettings', id: ctx.tenantId, productId: null }, { perHour: command.perHour }, ctx)]);
      return Ok({ perHour: command.perHour, updatedAt: ctx.now });
    });
  }
}

/**
 * ADR-0153 §7: the limit as the MCP side reads it on every reply (never cached: a change applies from the next call; replies already counted this hour keep
 * counting). No actor: the rate limiter that asks it decides nothing about who.
 */
export class McpReplyLimitSetting {
  constructor(private readonly settings: Pick<IntegrationSettings, 'mcpReplyLimit'>) {}

  async perHour(): Promise<number> {
    return (await this.settings.mcpReplyLimit())?.value ?? DEFAULT_MCP_REPLY_LIMIT_PER_HOUR;
  }
}
