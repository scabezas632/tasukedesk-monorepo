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

export const INTEGRATION_CONTENT_CONFIGURED = 'installation.integration-content-configured';

/** What the panel shows of the setting: its value and when it last changed (`null`: never set, so off). Never who changed it: the audit trail keeps that. */
export interface IntegrationContentView {
  readonly enabled: boolean;
  readonly updatedAt: Date | null;
}

/** ADR-0070 §5: the organization's administrator reads it, and so does a PRODUCT_ADMIN of any product (who never changes it). */
const mayRead = (actor: ActorRef): boolean => isTenantAdmin(actor) || (actor.type === 'AGENT' && actor.memberships.some((membership) => hasAtLeast(membership.role, 'PRODUCT_ADMIN')));

async function viewOf(settings: IntegrationSettings): Promise<IntegrationContentView> {
  const setting = await settings.contentInIntegrations();
  return setting === undefined ? { enabled: false, updatedAt: null } : { enabled: setting.enabled, updatedAt: setting.updatedAt };
}

/** ADR-0070: «Mostrar el contenido de los mensajes en las integraciones», as the organization's Slack page shows it. Off while it was never set (§8). */
export class GetIntegrationContent {
  constructor(private readonly settings: IntegrationSettings) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<IntegrationContentView, InsufficientRoleError>> {
    if (!mayRead(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(this.settings));
  }
}

export interface ConfigureIntegrationContentCommand {
  readonly actor: ActorRef;
  readonly enabled: boolean;
  readonly correlationId?: string;
}

/**
 * ADR-0070 §5: a TENANT_ADMIN turns the message content in integrations on or off for the whole organization (it reaches every product and team, so a
 * product administrator never decides it: golden rule 9, here). A real change is kept with its instant and author and recorded for the audit trail
 * (`installation.integration-content-configured`, `{ enabled }`), in one unit of work; setting the value it already has changes and records nothing. It edits
 * nothing already posted (§4): every post reads the value when it is composed.
 */
export class ConfigureIntegrationContent {
  constructor(
    private readonly settings: IntegrationSettings,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureIntegrationContentCommand): Promise<Result<IntegrationContentView, InsufficientRoleError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<IntegrationContentView, InsufficientRoleError>> => {
      const current = await viewOf(this.settings);
      if (current.enabled === command.enabled) return Ok(current);
      await this.settings.configureContentInIntegrations(command.enabled, ctx.now, actor.agentId);
      await this.events.record([eventOf(INTEGRATION_CONTENT_CONFIGURED, { type: 'IntegrationSettings', id: ctx.tenantId, productId: null }, { enabled: command.enabled }, ctx)]);
      return Ok({ enabled: command.enabled, updatedAt: ctx.now });
    });
  }
}

/**
 * ADR-0070 §4, §8: whether the organization shows message content in integrations, as an integration reads it when it composes each post (never cached: a
 * post waiting in a queue follows the value in force when it leaves). No actor: the system asks it for the organization of the task.
 */
export class IntegrationContentSwitch {
  constructor(private readonly settings: Pick<IntegrationSettings, 'contentInIntegrations'>) {}

  async isOn(): Promise<boolean> {
    return (await this.settings.contentInIntegrations())?.enabled === true;
  }
}
