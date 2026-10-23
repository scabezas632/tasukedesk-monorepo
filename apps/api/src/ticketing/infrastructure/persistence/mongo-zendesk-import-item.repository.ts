import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ImportAttachmentSkipReason } from '../../application/import-historical-ticket.js';
import { isZendeskId, ZENDESK_ID_MAX_DIGITS, zendeskIdsRefusal } from '../../application/ports/zendesk-import-item.repository.js';
import type {
  CollectedZendeskTicket,
  ZendeskImportItem,
  ZendeskImportItemCleanup,
  ZendeskImportItemFilter,
  ZendeskImportItemPosition,
  ZendeskImportItemReader,
  ZendeskImportItemRepository,
  ZendeskImportItemResult,
} from '../../application/ports/zendesk-import-item.repository.js';
import type { ZendeskImportItemOutcome } from '../../domain/zendesk-import-run.js';
import type { ZendeskImportItemDoc } from './zendesk-import-item.schema.js';

const OPTIONAL_FACTS = ['number', 'comments', 'reason', 'field', 'error', 'sideConversations'] as const;

/** The stored form of a Zendesk id: its digits zero-padded to a fixed width, so that string order is numeric order and no id loses a digit. */
const storedId = (zendeskId: string): string => zendeskId.padStart(ZENDESK_ID_MAX_DIGITS, '0');
/** A Zendesk id that is not one (never stored) finds nothing instead of being padded into some other id's key. */
const storedIdOf = (zendeskId: string): string | undefined => (isZendeskId(zendeskId) ? storedId(zendeskId) : undefined);
const zendeskIdOf = (stored: string): string => stored.replace(/^0+/, '');

function toItem(doc: ZendeskImportItemDoc): ZendeskImportItem {
  const facts: Record<string, unknown> = {};
  for (const key of OPTIONAL_FACTS) if (doc[key] !== undefined && doc[key] !== null) facts[key] = doc[key];
  return {
    runId: fromBinary(doc.runId),
    zendeskId: zendeskIdOf(doc.zendeskId),
    createdAt: doc.createdAt,
    zendeskStatus: doc.zendeskStatus,
    onlyIfImported: doc.onlyIfImported,
    outcome: doc.outcome as ZendeskImportItemOutcome,
    ...facts,
    attachmentsSkipped: (doc.pii?.attachmentsSkipped ?? []).map((file) => ({ commentId: file.commentId, fileName: file.fileName, reason: file.reason as ImportAttachmentSkipReason })),
  };
}

/**
 * `zendesk_import_items` (ADR-0079 §4) behind the tenant chokepoint, and the listing of a run's items for its report (§5) on the same mapping. Each write
 * joins the unit of work it is called in (the collection of a page with the run's counters, an item's outcome with them). The Zendesk id is stored as a
 * fixed-width decimal string: lossless for any 64-bit id, and the order of creation breaks ties as Zendesk numbers them.
 */
export class MongoZendeskImportItemRepository implements ZendeskImportItemRepository, ZendeskImportItemReader, ZendeskImportItemCleanup {
  constructor(private readonly items: TenantScopedCollection<ZendeskImportItemDoc>) {}

  async addCollected(runId: string, tickets: readonly CollectedZendeskTicket[]): Promise<readonly CollectedZendeskTicket[]> {
    const refusal = zendeskIdsRefusal(tickets);
    if (refusal !== undefined) throw refusal;
    const stored: CollectedZendeskTicket[] = [];
    for (const ticket of tickets) {
      const insert = {
        createdAt: ticket.createdAt,
        zendeskStatus: ticket.zendeskStatus,
        onlyIfImported: ticket.onlyIfImported,
        outcome: ticket.leftOut === undefined ? 'pending' : 'left_out',
        ...(ticket.leftOut === undefined ? {} : { reason: ticket.leftOut }),
        pii: { attachmentsSkipped: [] },
      };
      // An upsert that inserts matched nothing: a ticket the run had already (a page read again) is left as it was.
      const { matchedCount } = await this.items.updateOne({ runId: toBinary(runId), zendeskId: storedId(ticket.zendeskId) }, { $setOnInsert: insert }, { upsert: true });
      if (matchedCount === 0) stored.push(ticket);
    }
    return stored;
  }

  async nextPending(runId: string, limit: number): Promise<readonly ZendeskImportItem[]> {
    const docs = await this.items.find({ runId: toBinary(runId), outcome: 'pending' }, { sort: { createdAt: 1, zendeskId: 1 }, limit });
    return docs.map(toItem);
  }

  async recordResult(runId: string, zendeskId: string, result: ZendeskImportItemResult): Promise<boolean> {
    const id = storedIdOf(zendeskId);
    if (id === undefined) return false;
    const { attachmentsSkipped, ...facts } = result;
    const { matchedCount } = await this.items.updateOne(
      { runId: toBinary(runId), zendeskId: id, outcome: 'pending' },
      { $set: { ...facts, 'pii.attachmentsSkipped': (attachmentsSkipped ?? []).map((file) => ({ commentId: file.commentId, fileName: file.fileName, reason: file.reason })) } },
    );
    return matchedCount === 1;
  }

  async find(runId: string, zendeskId: string): Promise<ZendeskImportItem | undefined> {
    const id = storedIdOf(zendeskId);
    if (id === undefined) return undefined;
    const doc = await this.items.findOne({ runId: toBinary(runId), zendeskId: id });
    return doc === null ? undefined : toItem(doc);
  }

  /** Keyset paging on (creation time, Zendesk id), so the report never needs the whole run in one query; an outcome (and reason) narrows it on the order index. */
  async listAfter(runId: string, after: ZendeskImportItemPosition | undefined, limit: number, filter: ZendeskImportItemFilter = {}): Promise<readonly ZendeskImportItem[]> {
    const run = { runId: toBinary(runId), ...(filter.outcome === undefined ? {} : { outcome: filter.outcome }), ...(filter.reason === undefined ? {} : { reason: filter.reason }) };
    const query =
      after === undefined
        ? run
        : { ...run, $or: [{ createdAt: { $gt: after.createdAt } }, { createdAt: after.createdAt, zendeskId: { $gt: storedId(after.zendeskId) } }] };
    const docs = await this.items.find(query, { sort: { createdAt: 1, zendeskId: 1 }, limit });
    return docs.map(toItem);
  }

  /**
   * One delete per item, by its own id: the tenant chokepoint offers no bulk delete, so the cleanup goes a bounded batch at a time (its task is rescheduled
   * while there are more).
   */
  async deleteOfRuns(runIds: readonly string[], limit: number): Promise<number> {
    const docs = await this.items.find({ runId: { $in: runIds.map(toBinary) } }, { projection: { _id: 1 }, limit });
    let deleted = 0;
    for (const doc of docs as unknown as Array<{ readonly _id: unknown }>) deleted += (await this.items.deleteOne({ _id: doc._id })).deletedCount;
    return deleted;
  }

  async any(): Promise<boolean> {
    return (await this.items.findOne({}, { projection: { _id: 1 } })) !== null;
  }
}
