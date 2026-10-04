// Test-only aggregate used to exercise UnitOfWork, outbox, dispatcher, inbox and audit end to end.
// It is NOT a business aggregate (identity, products and ticketing are later slices).
import { AggregateRoot } from '../../../src/shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../../src/shared/kernel/domain-context.js';
import { DomainError } from '../../../src/shared/kernel/domain-error.js';
import { eventOf } from '../../../src/shared/kernel/event-factory.js';
import { Err, Ok } from '../../../src/shared/kernel/result.js';
import type { Result } from '../../../src/shared/kernel/result.js';

export class EmptySampleLabelError extends DomainError {
  readonly code = 'EMPTY_SAMPLE_LABEL';
  constructor() {
    super('A sample needs a label');
  }
}

export interface SampleSnapshot {
  id: string;
  version: number;
  label: string;
}

export const SAMPLE_CREATED = 'sample.created';
export const SAMPLE_RENAMED = 'sample.renamed';

export class Sample extends AggregateRoot<string> {
  private constructor(private state: SampleSnapshot) {
    super(state.id, state.version);
  }

  static create(label: string, ctx: DomainContext): Result<Sample, EmptySampleLabelError> {
    if (label.trim() === '') return Err(new EmptySampleLabelError());
    const sample = new Sample({ id: ctx.nextId(), version: 0, label });
    sample.record(eventOf(SAMPLE_CREATED, { type: 'Sample', id: sample.id, productId: null }, { sampleId: sample.id, label }, ctx));
    return Ok(sample);
  }

  static fromSnapshot(snapshot: SampleSnapshot): Sample {
    return new Sample(snapshot);
  }

  rename(label: string, ctx: DomainContext): Result<void, EmptySampleLabelError> {
    if (label.trim() === '') return Err(new EmptySampleLabelError());
    const from = this.state.label;
    this.state = { ...this.state, label };
    this.record(eventOf(SAMPLE_RENAMED, { type: 'Sample', id: this.id, productId: null }, { sampleId: this.id, from, to: label }, ctx));
    return Ok(undefined);
  }

  toSnapshot(): SampleSnapshot {
    return { ...this.state, version: this.version };
  }
}
