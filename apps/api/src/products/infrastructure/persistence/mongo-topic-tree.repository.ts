import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { CustomFieldRule } from '../../domain/custom-field-catalog.js';
import { TopicTree } from '../../domain/topic-tree.js';
import type { TopicSnapshot } from '../../domain/topic-tree.js';
import type { TopicTreeRepository } from '../../domain/topic-tree.repository.js';
import type { TopicNodeDoc, TopicTreeDoc } from './topic-tree.schema.js';

/** A stored topic as the domain sees it: ids in canonical text. Shared with the reader. */
export const topicOf = (node: TopicNodeDoc): TopicSnapshot => {
  const topic: TopicSnapshot = {
    id: fromBinary(node.id),
    parentTopicId: node.parentTopicId === null || node.parentTopicId === undefined ? null : fromBinary(node.parentTopicId),
    name: node.name,
    archived: node.archived,
  };
  // ADR-0118 §4: a topic stored before ADR-0118, or without rules, reads with none. The rule is the string the schema's `enum` let in; `fromSnapshot` checks it again.
  const rules = node.fieldRules ?? [];
  return rules.length === 0 ? topic : { ...topic, fieldRules: rules.map((r) => ({ fieldId: fromBinary(r.fieldId), rule: r.rule as CustomFieldRule })) };
};

const nodeOf = (t: TopicSnapshot) => {
  const node = { id: toBinary(t.id), parentTopicId: t.parentTopicId === null ? null : toBinary(t.parentTopicId), name: t.name, archived: t.archived };
  return t.fieldRules === undefined ? node : { ...node, fieldRules: t.fieldRules.map((r) => ({ fieldId: toBinary(r.fieldId), rule: r.rule })) };
};

const toAggregate = (doc: TopicTreeDoc): TopicTree => TopicTree.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, topics: doc.topics.map(topicOf) });

export class MongoTopicTreeRepository implements TopicTreeRepository {
  constructor(
    private readonly trees: TenantScopedCollection<TopicTreeDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByProduct(productId: string): Promise<Option<TopicTree>> {
    const doc = await this.trees.findOne({ _id: toBinary(productId) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByTopic(topicId: string): Promise<Option<TopicTree>> {
    const doc = await this.trees.findOne({ 'topics.id': toBinary(topicId) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  save(tree: TopicTree): Promise<Result<void, ConcurrencyError>> {
    const s = tree.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      topics: s.topics.map(nodeOf),
    };
    return this.writer.saveAggregate(this.trees, tree, { aggregateType: 'TopicTree', document });
  }
}
