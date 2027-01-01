import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { GetTicket, GetTicketQuery, TicketRead, TicketView } from '../../ticketing/application/get-ticket.js';
import { TicketNotFoundError } from '../../ticketing/domain/ticketing.errors.js';

/**
 * The panel's own read of a ticket (`GetTicket`), as every tool of an assistant reads it: it decides whether the agent may see the ticket. ADR-0191 §5: one
 * whose data are frozen does not exist for an assistant, not even for that of the privacy officer, who reads it whole in the panel; so no tool shows, answers,
 * changes nor downloads anything of it, and none says why.
 */
export class McpTicketReader {
  constructor(private readonly tickets: Pick<GetTicket, 'readWithThread'>) {}

  async execute(query: GetTicketQuery): Promise<Result<TicketView, TicketNotFoundError>> {
    const read = await this.readWithThread(query);
    return read.isErr() ? Err(read.unwrapErr()) : Ok(read.unwrap().view);
  }

  async readWithThread(query: GetTicketQuery): Promise<Result<TicketRead, TicketNotFoundError>> {
    const read = await this.tickets.readWithThread(query);
    if (read.isErr()) return read;
    const { view } = read.unwrap();
    return view.viewer === 'AGENT' && view.frozenAt !== undefined ? Err(new TicketNotFoundError()) : read;
  }
}
