import { ConcurrencyError } from '../../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../../src/shared/kernel/result.js';
import type { Option, Result } from '../../../src/shared/kernel/result.js';
import { Sample } from './sample.js';
import type { SampleSnapshot } from './sample.js';
import type { SampleRepository } from './sample.repository.js';

/** Same optimistic-concurrency contract as the Mongo repository; it runs the same contract suite. */
export class InMemorySampleRepository implements SampleRepository {
  private readonly rows = new Map<string, SampleSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Sample>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Sample.fromSnapshot({ ...row })));
  }

  save(sample: Sample): Promise<Result<void, ConcurrencyError>> {
    const snapshot = sample.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Sample', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...sample.pullEvents());
    return Promise.resolve(Ok(undefined));
  }
}
