import type { EventHandler } from '../../src/shared/application/event-handler.js';
import type { EventEnvelope } from '../../src/shared/application/event-envelope.js';

/** Handler that records what it received and can be told to fail, without any mocking framework. */
export class RecordingHandler implements EventHandler {
  readonly received: EventEnvelope[] = [];
  failWith: Error | undefined;

  constructor(
    readonly consumer: string,
    readonly eventTypes: EventHandler['eventTypes'] = '*',
  ) {}

  handle(event: EventEnvelope): Promise<void> {
    if (this.failWith !== undefined) return Promise.reject(this.failWith);
    this.received.push(event);
    return Promise.resolve();
  }

  get ids(): string[] {
    return this.received.map((e) => e.id);
  }
}
