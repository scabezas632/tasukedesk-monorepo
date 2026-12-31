import type { Option } from '../../../shared/kernel/result.js';
import type { RequestTicket } from '../../domain/personal-data-request.js';

/** The ticket a request came in, by the number people use (`IBU-1042`). Its number and its id, never what it says. */
export interface RequestTicketDirectory {
  findByNumber(number: string): Promise<Option<RequestTicket>>;
}
