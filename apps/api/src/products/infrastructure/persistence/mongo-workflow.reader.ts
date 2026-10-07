import type { Model } from 'mongoose';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { WorkflowReader, WorkflowVersionListCriteria, WorkflowVersionRow, WorkflowVersionSummary } from '../../application/ports/workflow.reader.js';
import type { WorkflowDoc } from './workflow.schema.js';

/**
 * What the store reads of a version for a list: the fields of a summary and the SIZE of the version, never its edges (a version holds up to a thousand of them). The order is the
 * number, descending, which the unique index `{ productId, number }` that guards the publishing serves backwards, so the planner reads in order and stops at the limit.
 */
export const WORKFLOW_VERSION_SUMMARY_PROJECTION = { productId: 1, number: 1, publishedAt: 1, transitionCount: { $size: '$transitions' } } as const;

type SummaryDoc = Pick<WorkflowDoc, '_id' | 'productId' | 'number' | 'publishedAt'> & { transitionCount: number };

const summaryOf = (doc: SummaryDoc): WorkflowVersionSummary => ({ id: fromBinary(doc._id), productId: fromBinary(doc.productId), number: doc.number, publishedAt: doc.publishedAt, transitionCount: doc.transitionCount });

const rowOf = (doc: WorkflowDoc): WorkflowVersionRow => ({
  id: fromBinary(doc._id),
  productId: fromBinary(doc.productId),
  number: doc.number,
  publishedAt: doc.publishedAt,
  transitions: doc.transitions.map((t) => ({
    fromStatusId: fromBinary(t.fromStatusId),
    toStatusId: fromBinary(t.toStatusId),
    conditions: { minimumRole: t.conditions.minimumRole as ProductRole | null, assigneeOnly: t.conditions.assigneeOnly, teamIds: t.conditions.teamIds.map((id: Binary) => fromBinary(id)) },
    validators: [...t.validators],
  })),
});

export class MongoWorkflowReader implements WorkflowReader {
  constructor(private readonly workflows: Model<WorkflowDoc>) {}

  async page(criteria: WorkflowVersionListCriteria): Promise<readonly WorkflowVersionSummary[]> {
    const productId = canonicalUuid(criteria.productId);
    if (productId === undefined) return []; // BSON UUIDs would throw on it
    const filter: Record<string, unknown> = { productId: toBinary(productId) };
    if (criteria.after !== undefined) filter['number'] = { $lt: criteria.after };
    // The driver's collection, not the model: the projection computes the size of the edges in the store, and the model would cast it away.
    const docs = await this.workflows.collection
      .aggregate([{ $match: filter }, { $sort: { number: -1 } }, { $limit: criteria.limit }, { $project: WORKFLOW_VERSION_SUMMARY_PROJECTION }])
      .toArray();
    return (docs as unknown as SummaryDoc[]).map(summaryOf);
  }

  async findVersion(productId: string, number: number): Promise<Option<WorkflowVersionRow>> {
    const canonical = canonicalUuid(productId);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = (await this.workflows.collection.findOne({ productId: toBinary(canonical), number } as never)) as unknown as WorkflowDoc | null;
    return doc === null ? None : Some(rowOf(doc));
  }
}
