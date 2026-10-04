import type { IdGenerator } from '../../src/shared/kernel/id-generator.js';

/** Counting generator that returns UUID-shaped ids, so parsing code under test still works. */
export class FakeIdGenerator implements IdGenerator {
  private counter = 0;

  next(): string {
    this.counter += 1;
    return `00000000-0000-7000-8000-${this.counter.toString(16).padStart(12, '0')}`;
  }
}
