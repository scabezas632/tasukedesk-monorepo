import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ImportAttachmentSkipReason } from '../../application/import-historical-ticket.js';
import type {
  CollectedZendeskTicket,
  ZendeskImportItem,
  ZendeskImportItemRepository,
  ZendeskImportItemResult,
} from '../../application/ports/zendesk-import-item.repository.js';
import type { ZendeskImportItemOutcome } from '../../domain/zendesk-import-run.js';
import type { ZendeskImportItemDoc } from './zendesk-import-item.schema.js';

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

/** A Zendesk id is digits only; one that is not (never stored) finds nothing instead of being cast. */
const numericId = (zendeskId: string): number | undefined => (/^\d{1,16}$/.test(zendeskId) ? Number(zendeskId) : undefined);

/**
 * `zendesk_import_items` (ADR-0079 §4) behind the tenant chokepoint. Each write joins the unit of work it is called in (the collection of a page with the
 * run's counters, an item's outcome with them). The Zendesk id is stored as a number so the order of creation breaks ties as Zendesk numbers them.
 */
export class MongoZendeskImportItemRepository implements ZendeskImportItemRepository {
  constructor(private readonly items: TenantScopedCollection<ZendeskImportItemDoc>) {}

  async addCollected(runId: string, tickets: readonly CollectedZendeskTicket[]): Promise<readonly CollectedZendeskTicket[]> {
    const stored: CollectedZendeskTicket[] = [];
    for (const ticket of tickets) {
      const zendeskId = numericId(ticket.zendeskId);
      if (zendeskId === undefined) throw new RangeError('A Zendesk id is digits only');
      const insert = {
        createdAt: ticket.createdAt,
        zendeskStatus: ticket.zendeskStatus,
        onlyIfImported: ticket.onlyIfImported,
        outcome: ticket.leftOut === undefined ? 'pending' : 'left_out',
        ...(ticket.leftOut === undefined ? {} : { reason: ticket.leftOut }),
        pii: { attachmentsSkipped: [] },
      };
      // An upsert that inserts matched nothing: a ticket the run had already (a page read again) is left as it was.
      const { matchedCount } = await this.items.updateOne({ runId: toBinary(runId), zendeskId }, { $setOnInsert: insert }, { upsert: true });
      if (matchedCount === 0) stored.push(ticket);
    }
    return stored;
  }

  async nextPending(runId: string, limit: number): Promise<readonly ZendeskImportItem[]> {
    const docs = await this.items.find({ runId: toBinary(runId), outcome: 'pending' }, { sort: { createdAt: 1, zendeskId: 1 }, limit });
    return docs.map(toItem);
  }

  async recordResult(runId: string, zendeskId: string, result: ZendeskImportItemResult): Promise<boolean> {
    const id = numericId(zendeskId);
    if (id === undefined) return false;
    const { attachmentsSkipped, ...facts } = result;
    const { matchedCount } = await this.items.updateOne(
      { runId: toBinary(runId), zendeskId: id, outcome: 'pending' },
      { $set: { ...facts, 'pii.attachmentsSkipped': (attachmentsSkipped ?? []).map((file) => ({ commentId: file.commentId, fileName: file.fileName, reason: file.reason })) } },
    );
    return matchedCount === 1;
  }

  async find(runId: string, zendeskId: string): Promise<ZendeskImportItem | undefined> {
    const id = numericId(zendeskId);
    if (id === undefined) return undefined;
    const doc = await this.items.findOne({ runId: toBinary(runId), zendeskId: id });
    return doc === null ? undefined : toItem(doc);
  }
}
