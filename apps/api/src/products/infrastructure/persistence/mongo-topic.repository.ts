import type { Model } from 'mongoose';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { TopicNameTakenError } from '../../domain/topic.errors.js';
import { Topic, topicNameKey } from '../../domain/topic.js';
import type { TopicRepository } from '../../domain/topic.repository.js';
import type { TopicDoc } from './topic.schema.js';

export class MongoTopicRepository implements TopicRepository {
  constructor(
    private readonly model: Model<TopicDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Topic>> {
    const doc = await this.model.findById(toBinary(id)).lean<TopicDoc>().exec();
    return doc === null ? None : Some(Topic.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, productId: fromBinary(doc.productId), name: doc.name, archived: doc.archived }));
  }

  async save(topic: Topic): Promise<Result<void, ConcurrencyError | TopicNameTakenError>> {
    const s = topic.toSnapshot();
    const document = { _id: toBinary(s.id), productId: toBinary(s.productId), name: s.name, nameKey: topicNameKey(s.name), archived: s.archived };
    try {
      return await this.writer.saveAggregate(this.model, topic, { aggregateType: 'Topic', document });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the name index means.
      if (isDuplicateKeyOn(error, 'productId', 'nameKey')) return Err(new TopicNameTakenError());
      throw error;
    }
  }
}
