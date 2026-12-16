import type { AutomationTicketGateway } from './automation-ticket.gateway.js';

/** What ticketing has to know of the rule being tried: its customer notice, which the real one is read from the stored rule when it runs. Absent when the rule sends none. */
export interface AutomationTrialDraft {
  readonly noticeTemplate?: string;
}

/**
 * Ticketing for the trial of a rule (ADR-0148 §5), which ticketing implements: the same gateway the engine uses, over the same use cases, except that what they
 * write stays in the gateway that was opened. A later action of the trial sees what an earlier one did; no ticket, message, event nor task is ever stored, and
 * no customer is written to. A notice to the customer answers whether it would leave for that ticket, and the code of what would stop it.
 */
export interface AutomationTrialTickets {
  /**
   * ADR-0154 §6: whether the ticket was opened by an internal request (it is the dependent ticket of a dependency), the only kind «Termina el ticket de origen» ever
   * runs on. Read only.
   */
  isInternalRequest(ticketId: string): Promise<boolean>;
  open(draft?: AutomationTrialDraft): AutomationTicketGateway;
}
