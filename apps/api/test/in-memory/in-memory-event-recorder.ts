import type { EventRecorder } from '../../src/shared/application/event-recorder.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';

/** Same contract as the real recorder: it keeps what was recorded, in order. `failWith` makes the store fail, to prove what a use case does when it cannot write. */
export class InMemoryEventRecorder implements EventRecorder {
  readonly events: DomainEvent[] = [];
  failWith: Error | undefined;

  record(events: readonly DomainEvent[]): Promise<void> {
    if (this.failWith !== undefined) return Promise.reject(this.failWith);
    this.events.push(...events);
    return Promise.resolve();
  }
}
