import type { OpenEscalationsReader } from '../application/ports/open-escalations.reader.js';

/**
 * The adapter of `OpenEscalationsReader` for Phase 1 (docs/08): escalations do not exist yet (they arrive in Phase 3), so no ticket
 * has an open one and the validator `NO_OPEN_ESCALATIONS` (golden rule 6) always passes. The rule is already enforced where it belongs:
 * every way into a SOLVED status carries the validator and the use case asks this port. When the escalations context exists it
 * implements the port and replaces this class in the module; nothing else changes.
 */
export class NoOpenEscalations implements OpenEscalationsReader {
  hasOpenEscalations(): Promise<boolean> {
    return Promise.resolve(false);
  }

  /** No escalation, no window: an escalation notice scheduled before Phase 3 (none can be) would be skipped as WINDOW_CLOSED. */
  openWindowOf(): Promise<string | null> {
    return Promise.resolve(null);
  }
}
