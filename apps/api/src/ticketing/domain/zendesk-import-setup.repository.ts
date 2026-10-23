import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { ZendeskImportSetup } from './zendesk-import-setup.js';

/** `zendesk_import_setups` (ADR-0079 §3): the one setup of the Zendesk import of the organization of the context, once it saved a mapping. */
export interface ZendeskImportSetupRepository {
  find(): Promise<Option<ZendeskImportSetup>>;
  /**
   * Writes the setup with its events (ADR-0021), conditional on the version it was loaded with. A stale write, or a second setup of the organization created
   * at the same time (a unique index on the organization), is `Err(ConcurrencyError)`; neither writes anything.
   */
  save(setup: ZendeskImportSetup): Promise<Result<void, ConcurrencyError>>;
}
