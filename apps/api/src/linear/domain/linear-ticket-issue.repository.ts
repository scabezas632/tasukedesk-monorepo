import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { LinearTicketIssue } from './linear-ticket-issue.js';

/** `linear_ticket_issues` (ADR-0124 §2): the Linear issue of each ticket of the organization of the context, one per ticket. */
export interface LinearTicketIssueRepository {
  /** `None` for a ticket without an issue, and for a value that is no id. */
  findByTicket(ticketId: string): Promise<Option<LinearTicketIssue>>;
  /** The ticket's issue whose Linear id is this one, in any letter case (a comment of Linear names its issue, ADR-0124 §3); `None` for no such issue or no id. */
  findByLinearIssue(linearIssueId: string): Promise<Option<LinearTicketIssue>>;
  /**
   * Writes the link with its events (ADR-0021), conditional on the version it was loaded with. A stale write, or a second link of the same ticket (a unique
   * index on the organization and the ticket: two requests reserving at once), is `Err(ConcurrencyError)` and writes nothing.
   */
  save(issue: LinearTicketIssue): Promise<Result<void, ConcurrencyError>>;
}
