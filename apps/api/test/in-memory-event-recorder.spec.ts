import { describe } from 'vitest';
import { InMemoryEventRecorder } from './in-memory/in-memory-event-recorder.js';
import { eventRecorderContract } from './support/event-recorder.contract.js';

describe('InMemoryEventRecorder', () => {
  eventRecorderContract(() => {
    const recorder = new InMemoryEventRecorder();
    return Promise.resolve({
      recorder,
      recordedIds: () => Promise.resolve(recorder.events.map((event) => event.id)),
      reset: () => Promise.resolve(),
    });
  });
});
