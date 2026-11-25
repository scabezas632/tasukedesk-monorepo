import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { CustomFieldUnification } from './custom-field-unification.js';

/** The `custom_field_unifications` collection (ADR-0120 §5 «Unificar»), in the organization of the context. */
export interface CustomFieldUnificationRepository {
  /** Any letter case of the id finds it; a value that is not an id finds nothing. */
  findById(id: string): Promise<Option<CustomFieldUnification>>;
  /** The unification still running for the product's field `localFieldId`, if any: at most one, as the catalog marks the field while it runs. */
  findRunningOf(localFieldId: string): Promise<Option<CustomFieldUnification>>;
  /** Every unification into the organization field, running or completed, newest first: what its page shows and what keeps the field read only meanwhile. */
  listInto(organizationFieldId: string): Promise<CustomFieldUnification[]>;
  /** Aggregate + outbox rows, one transaction, conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)` and writes nothing. */
  save(unification: CustomFieldUnification): Promise<Result<void, ConcurrencyError>>;
}
