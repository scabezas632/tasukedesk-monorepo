import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { CommonReply } from './common-reply.js';

/** The `common_replies` collection (ADR-0076 §4): one record per common reply, in the organization of the context. */
export interface CommonReplyRepository {
  findById(id: string): Promise<Option<CommonReply>>;
  /** Writes the record with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)` and writes nothing. */
  save(reply: CommonReply): Promise<Result<void, ConcurrencyError>>;
}
