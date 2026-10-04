import { Schema } from 'mongoose';
import type { Model } from 'mongoose';
import { AggregateWriter } from '../../../src/shared/infrastructure/persistence/aggregate-writer.js';
import type { VersionedDoc } from '../../../src/shared/infrastructure/persistence/aggregate-writer.js';
import { fromBinary, toBinary } from '../../../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../src/shared/kernel/domain-error.js';
import { None, Some } from '../../../src/shared/kernel/result.js';
import type { Option, Result } from '../../../src/shared/kernel/result.js';
import { Sample } from './sample.js';
import type { SampleRepository } from './sample.repository.js';

export interface SampleDoc extends VersionedDoc {
  label: string;
}

export const SampleSchema = new Schema<SampleDoc>(
  { _id: { type: Schema.Types.UUID, required: true }, version: { type: Number, required: true }, label: { type: String, required: true } },
  { collection: 'samples', versionKey: false, timestamps: false },
);

/** The shape every Mongo repository follows: lean read + mapper, `AggregateWriter` for the write. */
export class MongoSampleRepository implements SampleRepository {
  constructor(
    private readonly model: Model<SampleDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Sample>> {
    const doc = await this.model.findById(toBinary(id)).lean<SampleDoc>().exec();
    return doc === null ? None : Some(Sample.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, label: doc.label }));
  }

  save(sample: Sample): Promise<Result<void, ConcurrencyError>> {
    const snapshot = sample.toSnapshot();
    const events = sample.pullEvents(); // before the transaction: a re-run of the callback must not lose them
    return this.writer.save(this.model, {
      aggregateType: 'Sample',
      id: snapshot.id,
      expectedVersion: snapshot.version,
      document: { _id: toBinary(snapshot.id), label: snapshot.label },
      events,
    });
  }
}
