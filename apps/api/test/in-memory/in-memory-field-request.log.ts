import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import type { FieldRequest, FieldRequestLog } from '../../src/ticketing/application/ports/field-request.log.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo log: one request per id, read by ticket. */
export class InMemoryFieldRequestLog implements FieldRequestLog {
  private readonly rows = new TenantRows<FieldRequest>();

  record(request: FieldRequest): Promise<void> {
    if (this.rows.get(request.id) === undefined) this.rows.set(request.id, { ...request, fieldIds: [...request.fieldIds] });
    return Promise.resolve();
  }

  findById(id: string): Promise<Option<FieldRequest>> {
    const row = this.rows.get(canonicalUuid(id) ?? '');
    return Promise.resolve(row === undefined ? None : Some({ ...row, fieldIds: [...row.fieldIds] }));
  }

  requestedFieldIds(ticketId: string): Promise<ReadonlySet<string>> {
    const id = canonicalUuid(ticketId);
    return Promise.resolve(new Set(this.rows.values().filter((row) => row.ticketId === id).flatMap((row) => [...row.fieldIds])));
  }

  records(): FieldRequest[] {
    return this.rows.values().map((row) => ({ ...row, fieldIds: [...row.fieldIds] }));
  }
}
