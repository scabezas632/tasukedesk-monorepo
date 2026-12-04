import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { SlackDirectMessagesSettings } from './ports/integration-settings.js';

export const SLACK_DIRECT_MESSAGES_CHANGED = 'installation.slack-direct-messages-changed';

/** What the panel shows of the switch: its value and when it last changed (`null`: never set, so off). Never who changed it: the audit trail keeps that. */
export interface SlackDirectMessagesView {
  readonly enabled: boolean;
  readonly updatedAt: Date | null;
}

/** ADR-0140 §5: the organization's administrator reads it, and so does a PRODUCT_ADMIN of any product (who never changes it), like the message content in integrations (ADR-0070 §5). */
const mayRead = (actor: ActorRef): boolean => isTenantAdmin(actor) || (actor.type === 'AGENT' && actor.memberships.some((membership) => hasAtLeast(membership.role, 'PRODUCT_ADMIN')));

async function viewOf(settings: SlackDirectMessagesSettings): Promise<SlackDirectMessagesView> {
  const setting = await settings.slackDirectMessages();
  return setting === undefined ? { enabled: false, updatedAt: null } : { enabled: setting.enabled, updatedAt: setting.updatedAt };
}

/** ADR-0140 §5: «Mensajes directos», as the organization's Slack page shows it. Off while it was never set. */
export class GetSlackDirectMessages {
  constructor(private readonly settings: SlackDirectMessagesSettings) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<SlackDirectMessagesView, InsufficientRoleError>> {
    if (!mayRead(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(this.settings));
  }
}

export interface ChangeSlackDirectMessagesCommand {
  readonly actor: ActorRef;
  readonly enabled: boolean;
  readonly correlationId?: string;
}

/**
 * ADR-0140 §5: a TENANT_ADMIN turns the direct messages of Slack on or off for the whole organization, after updating the manifest of its Slack app (golden rule 9: decided
 * here, not by a guard). A real change is kept with its instant and author and recorded for the audit trail (`installation.slack-direct-messages-changed`, `{ enabled }`), in one
 * unit of work; setting the value it already has changes and records nothing. Nothing already sent is edited: each notice reads the value when it is created.
 */
export class ChangeSlackDirectMessages {
  constructor(
    private readonly settings: SlackDirectMessagesSettings,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ChangeSlackDirectMessagesCommand): Promise<Result<SlackDirectMessagesView, InsufficientRoleError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<SlackDirectMessagesView, InsufficientRoleError>> => {
      const current = await viewOf(this.settings);
      if (current.enabled === command.enabled) return Ok(current);
      await this.settings.configureSlackDirectMessages(command.enabled, ctx.now, actor.agentId);
      await this.events.record([eventOf(SLACK_DIRECT_MESSAGES_CHANGED, { type: 'IntegrationSettings', id: ctx.tenantId, productId: null }, { enabled: command.enabled }, ctx)]);
      return Ok({ enabled: command.enabled, updatedAt: ctx.now });
    });
  }
}

/**
 * ADR-0140 §3, §5: whether the organization turned on the direct messages, as the Slack context reads it when it decides a notice goes out as one (never cached: a notice
 * follows the value in force when it is created). No actor: the system asks it for the organization of the work in progress.
 */
export class SlackDirectMessagesSwitch {
  constructor(private readonly settings: Pick<SlackDirectMessagesSettings, 'slackDirectMessages'>) {}

  async isOn(): Promise<boolean> {
    return (await this.settings.slackDirectMessages())?.enabled === true;
  }
}
