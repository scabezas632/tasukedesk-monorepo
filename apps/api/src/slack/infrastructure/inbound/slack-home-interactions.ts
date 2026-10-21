import type { TakeEscalation } from '../../../escalations/application/escalation-actions.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { PublishSlackHome } from '../../application/publish-slack-home.js';
import { escalationRefusalTextOf } from './escalation-refusals.js';
import { SlackHomeAction } from './slack-actions.js';
import type { SlackInboundCopy } from './slack-inbound-copy.js';
import type { InboundEnvelope } from './slack-inbound-payloads.js';
import type { SlackActors } from './slack-inbound-ports.js';

type UseCase<T extends { execute(...args: never[]): unknown }> = Pick<T, 'execute'>;

/** What comes in from the Home tab: its opening, and a press of one of its buttons. */
export type HomeInbound = Extract<InboundEnvelope, { kind: 'HOME_OPENED' | 'HOME_ACTION' }>;

/** The use cases the Home's actions reach (ADR-0074 §3): the panel's own, with the same policies. Nothing here decides who may do what. */
export interface SlackHomeUseCases {
  readonly takeEscalation: UseCase<TakeEscalation>;
}

export interface SlackHomeInteractionsDeps {
  /** The installation's organization (Slack is single mode only, ADR-0054). */
  readonly tenantId: TenantId;
  readonly actors: SlackActors;
  readonly publish: Pick<PublishSlackHome, 'execute'>;
  readonly useCases: SlackHomeUseCases;
  /** Today's texts of SP-19: what an agent is told of an outcome or a refusal anywhere in Slack. */
  readonly copy: SlackInboundCopy;
  readonly logger: AppLogger;
}

/**
 * ADR-0074 §3-§5: what an agent does in their Home tab. The Home is the person's own view, not a channel, so there is no audience to check (golden rule 2 is
 * about channels): the Slack user is mapped to their agent now (golden rules 3 and 9), and a Slack user without one gets the fixed view, with nothing executed.
 * An action goes to the panel's use case with the mapped agent, which decides; there is no channel for an ephemeral answer, so the outcome (done, or today's
 * text of the refusal) is said at the top of the Home, published again right away for that agent and read as them. Nothing here reaches the customer.
 */
export class SlackHomeInteractions {
  constructor(private readonly deps: SlackHomeInteractionsDeps) {}

  async handle(inbound: HomeInbound): Promise<void> {
    const actor = await this.deps.actors.actorOf(inbound.userId);
    if (actor === undefined) {
      this.deps.logger.warn('slack_actor_unmapped', {});
      // Opened or Refresh: over the view Slack had; an action's press: the fixed view, read now.
      return this.publish(inbound.userId, undefined, inbound.kind === 'HOME_ACTION' && inbound.action !== SlackHomeAction.REFRESH ? undefined : inbound.hash);
    }
    if (inbound.kind === 'HOME_OPENED') return this.publish(inbound.userId, actor, inbound.hash);
    switch (inbound.action) {
      case SlackHomeAction.REFRESH:
        return this.publish(inbound.userId, actor, inbound.hash);
      case SlackHomeAction.TAKE_ESCALATION:
        return this.acted(inbound.userId, actor, () => this.take(actor, inbound.value.escalationId ?? ''));
    }
  }

  /** ADR-0074 §3, ADR-0055 §1: «Take escalation», for an active member of the team of the current leg (TakeEscalation decides). */
  private async take(actor: AgentActorRef, escalationId: string): Promise<string> {
    const { useCases, copy } = this.deps;
    const taken = await useCases.takeEscalation.execute({ actor, escalationId });
    return taken.isOk() ? copy.escalationTaken : this.refused(taken.unwrapErr(), escalationRefusalTextOf(copy, taken.unwrapErr(), 'TARGET_TEAM'));
  }

  /**
   * Runs an action and publishes the agent's Home again with what to say of it, read now: no hash, so the outcome is never lost to a publication made
   * meanwhile. A fault (not a refusal) is said there too, then let through for the sink to log its class.
   */
  private async acted(slackUserId: string, actor: AgentActorRef, action: () => Promise<string>): Promise<void> {
    let notice: string;
    try {
      notice = await action();
    } catch (error) {
      await this.publish(slackUserId, actor, undefined, this.deps.copy.failed).catch(() => undefined);
      throw error;
    }
    await this.publish(slackUserId, actor, undefined, notice);
  }

  /** A refusal, logged with its code only (never its message), told with today's texts. */
  private refused(error: DomainError, said: string): string {
    this.deps.logger.warn('slack_action_refused', { code: error.code });
    return said;
  }

  /** The Home of that Slack user, read as `actor` now (`undefined`: the fixed view). With no hash, it replaces whatever Slack shows. */
  private async publish(slackUserId: string, actor: AgentActorRef | undefined, hash: string | undefined, notice?: string): Promise<void> {
    await this.deps.publish.execute({ tenantId: this.deps.tenantId, slackUserId, actor, hash, ...(notice === undefined ? {} : { notice }) });
  }
}
