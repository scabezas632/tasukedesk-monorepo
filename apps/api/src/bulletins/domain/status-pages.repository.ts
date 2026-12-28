import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { StatusPages } from './status-pages.js';

export interface StatusPagesRepository {
  /** The public pages of an organization (their id is the tenant's): `None` for one that never turned one on. */
  findByTenant(tenantId: string): Promise<Option<StatusPages>>;
  /** Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation: an address is of one page, so two writers cannot both succeed on the same state. */
  save(pages: StatusPages): Promise<Result<void, ConcurrencyError>>;
}
