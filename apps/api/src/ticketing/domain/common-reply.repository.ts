import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { CommonReply } from './common-reply.js';

/** The `common_replies` collection (ADR-0076 §4): one record per common reply, in the organization of the context. */
export interface CommonReplyRepository {
  findById(id: string): Promise<Option<CommonReply>>;
  /** Writes the record with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)` and writes nothing. */
  save(reply: CommonReply): Promise<Result<void, ConcurrencyError>>;
  /**
   * The claim of one of its replies by the delivery (ADR-0076 §5): a write on the record, conditional on it being RELEASED, that joins the unit of work of the
   * claim, so that a concurrent write of the record (the undo) conflicts with it. False, and nothing written, when it is not RELEASED. Leaves the version.
   */
  countClaim(id: string): Promise<boolean>;
}
