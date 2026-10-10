import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { Workflow } from '../../domain/workflow.js';
import type { TransitionValidator } from '../../domain/workflow.js';
import type { WorkflowRepository } from '../../domain/workflow.repository.js';
import { WORKFLOW_VERSION_INDEX_KEY } from './workflow.schema.js';
import type { WorkflowDoc } from './workflow.schema.js';

// `minimumRole` and `validators` come back as the strings the schema's `enum` let in: the cast is the mapper's job, not a guess.
const toAggregate = (doc: WorkflowDoc): Workflow =>
  Workflow.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    number: doc.number,
    publishedAt: doc.publishedAt,
    transitions: doc.transitions.map((t) => ({
      fromStatusId: fromBinary(t.fromStatusId),
      toStatusId: fromBinary(t.toStatusId),
      conditions: { minimumRole: t.conditions.minimumRole as ProductRole | null, assigneeOnly: t.conditions.assigneeOnly, teamIds: t.conditions.teamIds.map((id) => fromBinary(id)) },
      validators: t.validators as TransitionValidator[],
    })),
  });

export class MongoWorkflowRepository implements WorkflowRepository {
  constructor(
    private readonly workflows: TenantScopedCollection<WorkflowDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findCurrent(productId: string): Promise<Option<Workflow>> {
    const doc = await this.workflows.findOne({ productId: toBinary(productId) }, { sort: { number: -1 } });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findVersion(productId: string, number: number): Promise<Option<Workflow>> {
    const doc = await this.workflows.findOne({ productId: toBinary(productId), number });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async save(workflow: Workflow): Promise<Result<void, ConcurrencyError>> {
    const s = workflow.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      productId: toBinary(s.productId),
      number: s.number,
      publishedAt: s.publishedAt,
      transitions: s.transitions.map((t) => ({
        fromStatusId: toBinary(t.fromStatusId),
        toStatusId: toBinary(t.toStatusId),
        conditions: { minimumRole: t.conditions.minimumRole, assigneeOnly: t.conditions.assigneeOnly, teamIds: t.conditions.teamIds.map((id) => toBinary(id)) },
        validators: t.validators,
      })),
    };
    try {
      return await this.writer.saveAggregate(this.workflows, workflow, { aggregateType: 'Workflow', document });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the version index means.
      if (isDuplicateKeyOn(error, ...(Object.keys(WORKFLOW_VERSION_INDEX_KEY) as [string, ...string[]]))) return Err(new ConcurrencyError('Workflow', s.productId)); // another admin published this number first
      throw error;
    }
  }
}
