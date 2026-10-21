import type { Option } from '../../../shared/kernel/result.js';

/** The tickets linked to an escalation, the origin ticket first (ADR-0066 §5). Ids only. */
export interface EscalationGroup {
  readonly originTicketId: string;
  readonly ticketIds: readonly string[];
}

/**
 * What the ticketing context asks of the escalations context for a common reply to an escalation's tickets (ADR-0076 §3): which tickets the escalation links
 * now. `None` for an escalation that does not exist in the organization. Who may send to them is ticketing's (the help desk of the origin ticket).
 */
export interface EscalationGroupReader {
  groupOf(escalationId: string): Promise<Option<EscalationGroup>>;
}
