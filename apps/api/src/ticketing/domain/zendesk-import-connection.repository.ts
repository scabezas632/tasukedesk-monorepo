import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { ZendeskImportConnection } from './zendesk-import-connection.js';

/** `zendesk_import_connections` (ADR-0079 §2): the one Zendesk connection of the organization of the context, if it ever connected. */
export interface ZendeskImportConnectionRepository {
  find(): Promise<Option<ZendeskImportConnection>>;
  /**
   * Writes the connection with its events (ADR-0021), conditional on the version it was loaded with. A stale write, or a second connection of the organization
   * created at the same time (a unique index on the organization), is `Err(ConcurrencyError)`; neither writes anything.
   */
  save(connection: ZendeskImportConnection): Promise<Result<void, ConcurrencyError>>;
}
