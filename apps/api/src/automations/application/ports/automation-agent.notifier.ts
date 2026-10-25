import type { AutomationActionOutcome } from '../../domain/automation-rule-run.js';
import type { AutomationNoticeRecipients } from '../../domain/automation-rule.js';
import type { AutomationActor } from './automation-ticket.gateway.js';

export interface AutomationAgentNoticeCommand {
  readonly actor: AutomationActor;
  readonly ticketId: string;
  readonly recipients: AutomationNoticeRecipients;
  /** The ticket as the rule saw it: whom `ASSIGNEE` and `OWNER_TEAM` mean now. */
  readonly assigneeId: string | null;
  readonly ownerTeamId: string;
  /** What the bell shows: «Automatización: <ruleName>» and the text its admin wrote (configuration, never a customer's words). */
  readonly ruleName: string;
  readonly text: string;
  /** The event the rule ran on: with the rule, the key of one notice per recipient, whatever handles the event again. */
  readonly triggerEventId: string;
}

/**
 * ADR-0085 §3, «avisar a agentes»: what the automations context asks of the notifications context, which implements it. It resolves the recipients (the
 * assignee, the active members of the owner team or of a named team of the product, or the named agents that still have a role in it) and records one bell
 * notice each. `DONE` when somebody was told, `UNCHANGED` when nobody was there to tell.
 */
export interface AutomationAgentNotifier {
  notify(command: AutomationAgentNoticeCommand): Promise<AutomationActionOutcome>;
}
