import type { AuditEntry } from '../../domain/audit-entry.js';

/** Write side used only by the projection. Appending an event id that is already stored changes nothing. */
export interface AuditEntryAppender {
  append(entry: AuditEntry): Promise<void>;
}
