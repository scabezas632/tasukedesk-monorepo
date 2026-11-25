import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { IntegrationSettings } from './ports/integration-settings.js';

export const MCP_CONTENT_DELEGATION_CONFIGURED = 'installation.mcp-content-delegation-configured';

/** What the panel shows of the flag: its value and when it last changed (`null`: never set, so off). Never who changed it: the audit trail keeps that. */
export interface McpContentDelegationView {
  readonly productAdminsMayConfigure: boolean;
  readonly updatedAt: Date | null;
}

/** Read like the MCP clients it sits next to (ADR-0103 §6): the organization's administrator, and a PRODUCT_ADMIN of any product, who never changes it. */
const mayRead = (actor: ActorRef): boolean => isTenantAdmin(actor) || (actor.type === 'AGENT' && actor.memberships.some((membership) => hasAtLeast(membership.role, 'PRODUCT_ADMIN')));

async function viewOf(settings: IntegrationSettings): Promise<McpContentDelegationView> {
  const setting = await settings.mcpContentDelegation();
  return setting === undefined ? { productAdminsMayConfigure: false, updatedAt: null } : { productAdminsMayConfigure: setting.value, updatedAt: setting.updatedAt };
}

/** ADR-0104 §7: whether a PRODUCT_ADMIN may turn the MCP content of their own products on and off, off while it was never set. */
export class GetMcpContentDelegation {
  constructor(private readonly settings: IntegrationSettings) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<McpContentDelegationView, InsufficientRoleError>> {
    if (!mayRead(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(this.settings));
  }
}

export interface ConfigureMcpContentDelegationCommand {
  readonly actor: ActorRef;
  readonly productAdminsMayConfigure: boolean;
  readonly correlationId?: string;
}

/**
 * ADR-0104 §7: a TENANT_ADMIN lets (or stops letting) a PRODUCT_ADMIN turn the four MCP content switches of their own products on and off; one flag for the
 * four (decided 2026-11-25). The organization answers for the data that leaves to third parties, so a product administrator never decides it (golden rule 9,
 * here). A real change is kept with its instant and author and recorded (`installation.mcp-content-delegation-configured`, `{ productAdminsMayConfigure }`) in
 * one unit of work; the same value changes and records nothing. Withdrawing it leaves the switches already on as they are: only who may change them changes.
 */
export class ConfigureMcpContentDelegation {
  constructor(
    private readonly settings: IntegrationSettings,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureMcpContentDelegationCommand): Promise<Result<McpContentDelegationView, InsufficientRoleError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<McpContentDelegationView, InsufficientRoleError>> => {
      const current = await viewOf(this.settings);
      if (current.productAdminsMayConfigure === command.productAdminsMayConfigure) return Ok(current);
      await this.settings.configureMcpContentDelegation(command.productAdminsMayConfigure, ctx.now, actor.agentId);
      await this.events.record([
        eventOf(MCP_CONTENT_DELEGATION_CONFIGURED, { type: 'IntegrationSettings', id: ctx.tenantId, productId: null }, { productAdminsMayConfigure: command.productAdminsMayConfigure }, ctx),
      ]);
      return Ok({ productAdminsMayConfigure: command.productAdminsMayConfigure, updatedAt: ctx.now });
    });
  }
}

/**
 * ADR-0104 §7: the flag as the products context reads it when a PRODUCT_ADMIN reads or changes the MCP content of a product (never cached: withdrawing it
 * applies to the next change). No actor: the policy that asks it decides who may.
 */
export class McpContentDelegationSwitch {
  constructor(private readonly settings: Pick<IntegrationSettings, 'mcpContentDelegation'>) {}

  async productAdminsMayConfigure(): Promise<boolean> {
    return (await this.settings.mcpContentDelegation())?.value === true;
  }
}
