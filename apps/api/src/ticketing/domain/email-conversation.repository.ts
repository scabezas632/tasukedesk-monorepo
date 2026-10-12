import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { EmailConversation } from './email-conversation.js';

/** The e-mail conversations of the tickets of the organization (ADR-0048 §4, §8). Writes join the unit of work in progress (the ticket's or the message's). */
export interface EmailConversationRepository {
  findByTicket(ticketId: string): Promise<Option<EmailConversation>>;
  /** `Err(ConcurrencyError)` on a stale write, or a second start of the same ticket's conversation. */
  save(conversation: EmailConversation): Promise<Result<void, ConcurrencyError>>;
}
