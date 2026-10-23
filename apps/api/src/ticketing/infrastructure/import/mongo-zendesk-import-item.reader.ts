import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ImportAttachmentSkipReason } from '../../application/import-historical-ticket.js';
import type { ZendeskImportItem, ZendeskImportItemPosition, ZendeskImportItemReader } from '../../application/ports/zendesk-import-item.repository.js';
import type { ZendeskImportItemOutcome } from '../../domain/zendesk-import-run.js';
import type { ZendeskImportItemDoc } from '../persistence/zendesk-import-item.schema.js';

const OPTIONAL_FACTS = ['number', 'comments', 'reason', 'field', 'error', 'sideConversations'] as const;

function toItem(doc: ZendeskImportItemDoc): ZendeskImportItem {
  const facts: Record<string, unknown> = {};
  for (const key of OPTIONAL_FACTS) if (doc[key] !== undefined && doc[key] !== null) facts[key] = doc[key];
  return {
    runId: fromBinary(doc.runId),
    zendeskId: String(doc.zendeskId),
    createdAt: doc.createdAt,
    zendeskStatus: doc.zendeskStatus,
    onlyIfImported: doc.onlyIfImported,
    outcome: doc.outcome as ZendeskImportItemOutcome,
    ...facts,
    attachmentsSkipped: (doc.pii?.attachmentsSkipped ?? []).map((file) => ({ commentId: file.commentId, fileName: file.fileName, reason: file.reason as ImportAttachmentSkipReason })),
  };
}

/**
 * The items of a run of `zendesk_import_items` (ADR-0079 §5) a page at a time, in the order the import handles them, behind the tenant chokepoint: what the
 * command's report reads, so the report never needs the whole run in one query. Keyset paging on (creation time, Zendesk id), the number Zendesk gives.
 */
export class MongoZendeskImportItemReader implements ZendeskImportItemReader {
  constructor(private readonly items: TenantScopedCollection<ZendeskImportItemDoc>) {}

  async listAfter(runId: string, after: ZendeskImportItemPosition | undefined, limit: number): Promise<readonly ZendeskImportItem[]> {
    const run = { runId: toBinary(runId) };
    const filter =
      after === undefined
        ? run
        : { ...run, $or: [{ createdAt: { $gt: after.createdAt } }, { createdAt: after.createdAt, zendeskId: { $gt: Number(after.zendeskId) } }] };
    const docs = await this.items.find(filter, { sort: { createdAt: 1, zendeskId: 1 }, limit });
    return docs.map(toItem);
  }
}
