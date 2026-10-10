import { Workflow } from '../../src/products/domain/workflow.js';
import type { WorkflowSnapshot } from '../../src/products/domain/workflow.js';
import type { WorkflowRepository } from '../../src/products/domain/workflow.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository: insert-only versions, one per (product, number). */
export class InMemoryWorkflowRepository implements WorkflowRepository {
  private readonly rows = new TenantRows<WorkflowSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findCurrent(productId: string): Promise<Option<Workflow>> {
    const versions = [...this.rows.values()].filter((r) => r.productId === productId);
    const current = versions.sort((a, b) => b.number - a.number)[0];
    return Promise.resolve(current === undefined ? None : Some(Workflow.fromSnapshot(current)));
  }

  findVersion(productId: string, number: number): Promise<Option<Workflow>> {
    const row = [...this.rows.values()].find((r) => r.productId === productId && r.number === number);
    return Promise.resolve(row === undefined ? None : Some(Workflow.fromSnapshot(row)));
  }

  save(workflow: Workflow): Promise<Result<void, ConcurrencyError>> {
    const snapshot = workflow.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    if ((stored?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Workflow', snapshot.productId)));
    const rival = [...this.rows.values()].some((r) => r.id !== snapshot.id && r.productId === snapshot.productId && r.number === snapshot.number);
    if (rival) return Promise.resolve(Err(new ConcurrencyError('Workflow', snapshot.productId)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...workflow.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** What is stored, as snapshots: the source of the in-memory reader. */
  snapshots(): WorkflowSnapshot[] {
    return [...this.rows.values()].map((row) => Workflow.fromSnapshot(row).toSnapshot());
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
