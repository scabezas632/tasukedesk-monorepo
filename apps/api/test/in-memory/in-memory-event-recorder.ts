import { assertRecordOptions } from '../../src/shared/application/event-recorder.js';
import type { EventRecorder, RecordOptions } from '../../src/shared/application/event-recorder.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';

/**
 * Same contract as the real recorder: it keeps what was recorded, in order, and an event under a dedupe key already recorded in its tenant is skipped
 * (ADR-0075). `failWith` makes the store fail, to prove what a use case does when it cannot write.
 */
export class InMemoryEventRecorder implements EventRecorder {
  readonly events: DomainEvent[] = [];
  failWith: Error | undefined;
  private readonly keys = new Set<string>();

  // eslint-disable-next-line @typescript-eslint/require-await -- async so a refused key rejects, as the real recorder does
  async record(events: readonly DomainEvent[], options?: RecordOptions): Promise<void> {
    assertRecordOptions(events, options);
    if (this.failWith !== undefined) throw this.failWith;
    const key = options?.dedupeKey === undefined || events[0] === undefined ? undefined : `${events[0].tenantId}:${options.dedupeKey}`;
    if (key !== undefined) {
      if (this.keys.has(key)) return;
      this.keys.add(key);
    }
    this.events.push(...events);
  }
}
