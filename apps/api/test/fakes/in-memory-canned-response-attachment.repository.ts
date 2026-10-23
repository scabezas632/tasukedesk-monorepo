import { CannedResponseAttachment } from '../../src/canned-responses/domain/canned-response-attachment.js';
import type { CannedResponseAttachmentSnapshot } from '../../src/canned-responses/domain/canned-response-attachment.js';
import type { CannedResponseAttachmentRepository } from '../../src/canned-responses/domain/canned-response-attachment.repository.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

const idsOf = (values: readonly string[]): Set<string> => new Set(values.flatMap((value) => canonicalUuid(value) ?? []));

/** Same contract as the Mongo store of a quick reply's own files. */
export class InMemoryCannedResponseAttachmentRepository implements CannedResponseAttachmentRepository {
  private readonly rows = new TenantRows<CannedResponseAttachmentSnapshot>();

  add(file: CannedResponseAttachment): Promise<void> {
    this.rows.set(file.id, file.toSnapshot());
    return Promise.resolve();
  }

  listOf(cannedResponseIds: readonly string[]): Promise<CannedResponseAttachment[]> {
    const replies = idsOf(cannedResponseIds);
    const rows = this.rows.values().filter((row) => replies.has(row.cannedResponseId));
    return Promise.resolve(rows.sort((a, b) => a.id.localeCompare(b.id)).map((row) => CannedResponseAttachment.fromSnapshot(row)));
  }

  remove(ids: readonly string[]): Promise<void> {
    for (const id of idsOf(ids)) this.rows.delete(id);
    return Promise.resolve();
  }

  /** Every row of the current tenant (for assertions). */
  all(): CannedResponseAttachmentSnapshot[] {
    return this.rows.values();
  }
}
