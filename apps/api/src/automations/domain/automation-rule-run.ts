import type { AutomationActionType, AutomationEvent } from './automation-rule.js';

/** What one action of a rule did to a ticket (ADR-0085 §4, §7): it changed it, the ticket already was so, or it could not, with the code that refused it. */
export interface AutomationActionOutcome {
  readonly outcome: 'DONE' | 'UNCHANGED' | 'REFUSED';
  /** The stable code of the refusal (a domain error's, or the engine's own); absent unless `REFUSED`. */
  readonly code?: string;
}

/** The value a field had before an action and the one it has after it (ADR-0148 §1): an id or a closed-set code, `null` for none. Never a name. */
export interface AutomationFieldChange {
  readonly from: string | null;
  readonly to: string | null;
}

export interface AutomationActionRun extends AutomationActionOutcome {
  readonly type: AutomationActionType;
  /**
   * What a field action changed (assignee, priority, topic; the status for a status or a category): both values are the same when it was `UNCHANGED`. Absent for
   * a refused action, for a note, a tag or a notice, and in the runs logged before ADR-0148.
   */
  readonly change?: AutomationFieldChange;
}

/**
 * One application of a rule to a ticket (ADR-0085 §7, «historial de ejecuciones»): when it ran, on which ticket, because of what, and what each action did,
 * in the rule's order. Ids, closed sets and codes only: never a name, a note or a template (golden rule 7).
 */
export interface AutomationRuleRun {
  readonly id: string;
  readonly ruleId: string;
  readonly productId: string;
  readonly ticketId: string;
  /** The event of the ticket the rule ran on; `null` for a rule by time, which runs on the hourly check (ADR-0085 §4). */
  readonly event: AutomationEvent | null;
  /** The id of that event, or of the application of a rule by time: a rule runs once per both and ticket. */
  readonly triggerEventId: string;
  readonly ranAt: Date;
  readonly actions: readonly AutomationActionRun[];
}

/** The `automation_rule_runs` collection: the history of each rule, newest first, by keyset on the run id (UUIDv7). */
export interface AutomationRuleRunLog {
  /** Idempotent per rule and trigger event: a second record of the same run changes nothing. */
  record(run: AutomationRuleRun): Promise<void>;
  /** The runs of a rule newer-first, `limit` of them, after the run `after` when given. */
  pageOf(ruleId: string, page: { readonly limit: number; readonly after?: string }): Promise<AutomationRuleRun[]>;
  /** When each of these rules last ran, by rule id (ADR-0148 §3); a rule without runs kept is left out. The history keeps a run 90 days, so this does too. */
  lastRanAtOf(ruleIds: readonly string[]): Promise<ReadonlyMap<string, Date>>;
}

/** ADR-0085 §4: after this many automatic changes of a ticket's fields and notes, the rules stop changing it, and the panel flags it to review the rules. */
export const AUTOMATION_TICKET_CHANGE_LIMIT = 100;

/**
 * The `automation_ticket_tallies` collection: how many automatic changes (fields and notes, never customer notices) the rules made to each ticket. A
 * collection of its own, so counting never writes the ticket and never conflicts with its optimistic version. A ticket at the limit is flagged by that.
 */
export interface AutomationTicketTally {
  changesOf(ticketId: string): Promise<number>;
  /**
   * Counts one more automatic change of the ticket, once per `changeKey` (the trigger event, the rule and the action's place in it): an event handled again
   * after a retry or a redelivery counts nothing twice. Answers the total after it, the same total again for a key already counted.
   */
  add(ticketId: string, productId: string, changeKey: string, at: Date): Promise<number>;
}
