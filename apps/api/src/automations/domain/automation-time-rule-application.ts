/**
 * ADR-0085 §4, «sin repetirse»: a rule by time applied to a ticket while the ticket was in the status it entered at `statusEnteredAt`. While it is
 * remembered, the hourly check does not apply the rule to the ticket again in that same stay in the status; it is forgotten (the rule is re-armed) when a
 * change of the ticket makes the rule's condition stop holding. Ids and instants only.
 */
export interface AutomationTimeRuleApplication {
  readonly id: string;
  readonly ruleId: string;
  readonly productId: string;
  readonly ticketId: string;
  readonly statusEnteredAt: Date;
  readonly appliedAt: Date;
}

/** The `automation_time_rule_applications` collection: at most one per rule and ticket. */
export interface AutomationTimeRuleApplications {
  /** Remembers the rule applied to the ticket, replacing what was remembered for both: the id is kept from the first one. */
  remember(application: AutomationTimeRuleApplication): Promise<void>;
  /** For each of these tickets the rule is remembered for, the instant the ticket had entered its status then. Unknown ids and values that are not ids are passed by. */
  appliedTo(ruleId: string, ticketIds: readonly string[]): Promise<ReadonlyMap<string, Date>>;
  /**
   * ADR-0091 §5: a page of the tickets the rule is remembered for, by ticket id, `limit` of them after the ticket `after`: what a change of a company's tags
   * walks to re-arm a rule on company tags. Empty for a value that is not an id.
   */
  ofRule(ruleId: string, limit: number, after?: string): Promise<AutomationTimeRuleApplication[]>;
  /** Every rule remembered for the ticket. */
  ofTicket(ticketId: string): Promise<AutomationTimeRuleApplication[]>;
  /**
   * The rule is re-armed for the ticket, only while what is remembered is still the application of the stay that entered its status at `statusEnteredAt`:
   * one remembered since for a new stay is kept, so a late change of the ticket never re-arms what the hourly check applied after it. Idempotent.
   */
  forget(ruleId: string, ticketId: string, statusEnteredAt: Date): Promise<void>;
  /** The rule is re-armed for every ticket: its trigger or conditions were edited, or it was deleted. Idempotent. */
  forgetRule(ruleId: string): Promise<void>;
}
