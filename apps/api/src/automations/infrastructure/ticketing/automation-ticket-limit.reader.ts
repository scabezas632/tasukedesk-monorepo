import type { AutomationTicketLimitReader } from '../../../ticketing/application/ports/automation-ticket-limit.reader.js';
import { AUTOMATION_TICKET_CHANGE_LIMIT } from '../../domain/automation-rule-run.js';
import type { AutomationTicketTally } from '../../domain/automation-rule-run.js';

/** Reads `automation_ticket_tallies` for `GetTicket` (ADR-0085 §4). */
export class AutomationTicketLimitReaderAdapter implements AutomationTicketLimitReader {
  constructor(private readonly tally: AutomationTicketTally) {}

  async limitReached(ticketId: string): Promise<boolean> {
    return (await this.tally.changesOf(ticketId)) >= AUTOMATION_TICKET_CHANGE_LIMIT;
  }
}
