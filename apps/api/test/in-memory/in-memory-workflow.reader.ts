import type { WorkflowReader, WorkflowVersionListCriteria, WorkflowVersionRow, WorkflowVersionSummary } from '../../src/products/application/ports/workflow.reader.js';
import type { WorkflowSnapshot } from '../../src/products/domain/workflow.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

const summaryOf = (s: WorkflowSnapshot): WorkflowVersionSummary => ({ id: s.id, productId: s.productId, number: s.number, publishedAt: s.publishedAt, transitionCount: s.transitions.length });
const rowOf = (s: WorkflowSnapshot): WorkflowVersionRow => ({
  id: s.id,
  productId: s.productId,
  number: s.number,
  publishedAt: s.publishedAt,
  transitions: s.transitions.map((t) => ({ fromStatusId: t.fromStatusId, toStatusId: t.toStatusId, conditions: { ...t.conditions, teamIds: [...t.conditions.teamIds] }, validators: [...t.validators] })),
});

/** Same contract as the Mongo reader, over the rows of an in-memory repository. */
export class InMemoryWorkflowReader implements WorkflowReader {
  constructor(private readonly source: { snapshots(): WorkflowSnapshot[] }) {}

  page(criteria: WorkflowVersionListCriteria): Promise<readonly WorkflowVersionSummary[]> {
    const productId = canonicalUuid(criteria.productId);
    if (productId === undefined) return Promise.resolve([]);
    const { after } = criteria;
    const rows = this.source
      .snapshots()
      .filter((s) => s.productId === productId)
      .filter((s) => after === undefined || s.number < after)
      .sort((a, b) => b.number - a.number)
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(summaryOf));
  }

  findVersion(productId: string, number: number): Promise<Option<WorkflowVersionRow>> {
    const canonical = canonicalUuid(productId);
    const found = canonical === undefined ? undefined : this.source.snapshots().find((s) => s.productId === canonical && s.number === number);
    return Promise.resolve(found === undefined ? None : Some(rowOf(found)));
  }
}
