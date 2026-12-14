import { createHash } from 'node:crypto';
import type { AutomationAgentNoticeCommand, AutomationAgentNotifier } from '../../automations/application/ports/automation-agent.notifier.js';
import type { AutomationActionOutcome } from '../../automations/domain/automation-rule-run.js';
import type { EscalationTeamDirectory } from '../../escalations/application/ports/escalation-team.directory.js';
import type { AgentProductAccessQuery } from '../../products/application/ports/agent-product-access.query.js';
import { trialPort } from '../../shared/application/trial-port.js';
import { NotifyAgents } from '../application/notify-agents.js';
import type { NotifyAgentsDeps } from '../application/notify-agents.js';
import type { AgentNotificationRepository } from '../domain/agent-notification.repository.js';

/**
 * The store keeps one notice per recipient and source key, and one event may run several rules: the key is a UUID derived from the event and the rule
 * (version 8, RFC 9562), the same on every delivery of the event.
 */
export function automationNoticeKeyOf(eventId: string, ruleId: string): string {
  const bytes = createHash('sha256').update(`automation-notice:${eventId.toLowerCase()}:${ruleId.toLowerCase()}`).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Implements the automations port (ADR-0085 §3) over `NotifyAgents` with the rule's actor. Recipients are read when the rule runs, as the escalation notices
 * read theirs: a team's members are its active agents (agents leave every team when they are deactivated or lose their role) and only of a team of the rule's
 * product; a named agent must still hold a role in it (golden rule 9: identity says, never a token). Ids only cross: the bell words the notice itself.
 */
export class NotificationsAutomationAgentNotifier implements AutomationAgentNotifier {
  constructor(
    private readonly agents: Pick<NotifyAgents, 'execute'>,
    private readonly teams: EscalationTeamDirectory,
    private readonly access: AgentProductAccessQuery,
  ) {}

  async notify(command: AutomationAgentNoticeCommand): Promise<AutomationActionOutcome> {
    const recipientIds = await this.recipientsOf(command);
    if (recipientIds.length === 0) return { outcome: 'UNCHANGED' };
    const { actor, ticketId, ruleName, text } = command;
    const result = await this.agents.execute({
      actor,
      sourceEventId: automationNoticeKeyOf(command.triggerEventId, actor.ruleId),
      trigger: { kind: 'AUTOMATION_NOTICE', ticketId, recipientIds, automation: { ruleId: actor.ruleId, ruleName, text } },
    });
    if (result.isErr()) return { outcome: 'REFUSED', code: result.unwrapErr().code };
    return result.unwrap().recipients === 0 ? { outcome: 'UNCHANGED' } : { outcome: 'DONE' };
  }

  private async recipientsOf(command: AutomationAgentNoticeCommand): Promise<readonly string[]> {
    const { recipients, actor } = command;
    switch (recipients.kind) {
      case 'ASSIGNEE':
        return command.assigneeId === null ? [] : [command.assigneeId];
      case 'OWNER_TEAM':
        return this.membersOf(command.ownerTeamId, actor.productId);
      case 'TEAM':
        return this.membersOf(recipients.teamId, actor.productId);
      case 'AGENTS': {
        const allowed: string[] = [];
        for (const agentId of recipients.agentIds) if ((await this.access.roleIn(agentId, actor.productId)).isSome()) allowed.push(agentId);
        return allowed;
      }
    }
  }

  private async membersOf(teamId: string, productId: string): Promise<readonly string[]> {
    const team = await this.teams.find(teamId);
    return team.isSome() && team.unwrap().productId === productId ? team.unwrap().memberIds : [];
  }
}

/**
 * The notifier for the trial of a rule (ADR-0148 §5): the same recipients and the same use case over a store that keeps nothing, and no event of the notice. It
 * answers whether somebody would be told, and tells nobody.
 */
export function trialAutomationAgentNotifier(deps: Omit<NotifyAgentsDeps, 'notifications' | 'announcing'>, teams: EscalationTeamDirectory, access: AgentProductAccessQuery): AutomationAgentNotifier {
  const notifications = trialPort<AgentNotificationRepository>('AgentNotificationRepository', { add: () => Promise.resolve(true) });
  return new NotificationsAutomationAgentNotifier(new NotifyAgents({ ...deps, notifications }), teams, access);
}
