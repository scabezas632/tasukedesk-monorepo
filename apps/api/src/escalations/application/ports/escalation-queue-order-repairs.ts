import type { EscalationSnapshot } from '../../domain/escalation.js';

/** What finds and corrects the escalations whose filter and order fields an older version of the API left behind (ADR-0161 §10). */
export interface EscalationQueueOrderRepairs {
  /** The ids of the escalations to look at, in id order after `afterId`, at most `limit`: every open one, and a closed one without the copy of its first ticket. No list filters a closed one by its SLA. */
  idsToRepair(limit: number, afterId?: string): Promise<readonly string[]>;
  /**
   * Writes when the escalation is breached and at risk, as `save` would write them, only where they differ and only on the version of the snapshot: a save in between keeps its own. Nothing else of the
   * escalation changes, its version included. `true` when it wrote.
   */
  writeSlaInstants(snapshot: EscalationSnapshot): Promise<boolean>;
}
