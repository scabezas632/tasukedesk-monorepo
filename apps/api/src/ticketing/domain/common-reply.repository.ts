import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { CommonReply } from './common-reply.js';

/** The `common_replies` collection (ADR-0076 §4): one record per common reply, in the organization of the context. */
export interface CommonReplyRepository {
  findById(id: string): Promise<Option<CommonReply>>;
  /** ADR-0072 §8: the records that hold one of these files, as a source or as a ticket's copy of one. */
  findHoldingFiles(attachmentIds: readonly string[]): Promise<readonly CommonReply[]>;
  /**
   * ADR-0095 §2 (`REPLY_PENDING`), ADR-0076 §4: whether a common reply that is still PREPARING has a reply for the ticket on its way (not processed yet, or
   * written and held). Once released its replies are SCHEDULED messages of their tickets, which the messages answer. Any spelling of an id finds it; a value that
   * is not an id has none.
   */
  hasPreparingReplyFor(ticketId: string): Promise<boolean>;
  /** Writes the record with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)` and writes nothing. */
  save(reply: CommonReply): Promise<Result<void, ConcurrencyError>>;
  /**
   * A write on the record conditional on it being RELEASED (ADR-0076 §5), joining the unit of work it is called in, so a concurrent write of the record (the
   * undo) conflicts with it: the claim of a reply, and the end of its delivery, rely on it instead of a read. False, and nothing written, when it is not
   * RELEASED. Leaves the version.
   */
  touchReleased(id: string): Promise<boolean>;
}
