import { compareZendeskIds, zendeskIdsRefusal } from '../../src/ticketing/application/ports/zendesk-import-item.repository.js';
import type {
  CollectedZendeskTicket,
  ZendeskImportItem,
  ZendeskImportItemCleanup,
  ZendeskImportItemFilter,
  ZendeskImportItemPosition,
  ZendeskImportItemReader,
  ZendeskImportItemRepository,
  ZendeskImportItemResult,
} from '../../src/ticketing/application/ports/zendesk-import-item.repository.js';
import { testTenants } from '../support/tenant.js';
import { TenantRows } from './tenant-rows.js';

/** Unique per organization, run and Zendesk id, as the Mongo index (the rows themselves are kept apart by tenant too). */
const keyOf = (runId: string, zendeskId: string): string => `${testTenants.current()}:${runId}:${zendeskId}`;
const byCreation = (a: ZendeskImportItem, b: ZendeskImportItem): number => a.createdAt.getTime() - b.createdAt.getTime() || compareZendeskIds(a.zendeskId, b.zendeskId);
const copy = (item: ZendeskImportItem): ZendeskImportItem => ({ ...item, createdAt: new Date(item.createdAt), attachmentsSkipped: item.attachmentsSkipped.map((file) => ({ ...file })) });

/** Same contract as the Mongo repository and reader: one item per run and Zendesk id, oldest first. */
export class InMemoryZendeskImportItemRepository implements ZendeskImportItemRepository, ZendeskImportItemReader, ZendeskImportItemCleanup {
  private readonly rows = new TenantRows<ZendeskImportItem>();

  addCollected(runId: string, tickets: readonly CollectedZendeskTicket[]): Promise<readonly CollectedZendeskTicket[]> {
    const refusal = zendeskIdsRefusal(tickets);
    if (refusal !== undefined) return Promise.reject(refusal);
    const stored: CollectedZendeskTicket[] = [];
    for (const ticket of tickets) {
      if (this.rows.get(keyOf(runId, ticket.zendeskId)) !== undefined) continue;
      const { leftOut, ...fields } = ticket;
      this.rows.set(keyOf(runId, ticket.zendeskId), {
        ...fields,
        createdAt: new Date(ticket.createdAt),
        runId,
        outcome: leftOut === undefined ? 'pending' : 'left_out',
        ...(leftOut === undefined ? {} : { reason: leftOut }),
        attachmentsSkipped: [],
      });
      stored.push(ticket);
    }
    return Promise.resolve(stored);
  }

  nextPending(runId: string, limit: number): Promise<readonly ZendeskImportItem[]> {
    return Promise.resolve(
      this.rows
        .values()
        .filter((item) => item.runId === runId && item.outcome === 'pending')
        .sort(byCreation)
        .slice(0, limit)
        .map(copy),
    );
  }

  recordResult(runId: string, zendeskId: string, result: ZendeskImportItemResult): Promise<boolean> {
    const item = this.rows.get(keyOf(runId, zendeskId));
    if (item?.outcome !== 'pending') return Promise.resolve(false);
    const { attachmentsSkipped, ...facts } = result;
    this.rows.set(keyOf(runId, zendeskId), { ...item, ...facts, attachmentsSkipped: (attachmentsSkipped ?? []).map((file) => ({ ...file })) });
    return Promise.resolve(true);
  }

  find(runId: string, zendeskId: string): Promise<ZendeskImportItem | undefined> {
    const item = this.rows.get(keyOf(runId, zendeskId));
    return Promise.resolve(item === undefined ? undefined : copy(item));
  }

  listAfter(runId: string, after: ZendeskImportItemPosition | undefined, limit: number, filter: ZendeskImportItemFilter = {}): Promise<readonly ZendeskImportItem[]> {
    const matches = (item: ZendeskImportItem): boolean => (filter.outcome === undefined || item.outcome === filter.outcome) && (filter.reason === undefined || item.reason === filter.reason);
    const isAfter = (item: ZendeskImportItem): boolean =>
      after === undefined || item.createdAt.getTime() > after.createdAt.getTime() || (item.createdAt.getTime() === after.createdAt.getTime() && compareZendeskIds(item.zendeskId, after.zendeskId) > 0);
    return Promise.resolve(
      this.rows
        .values()
        .filter((item) => item.runId === runId && isAfter(item) && matches(item))
        .sort(byCreation)
        .slice(0, limit)
        .map(copy),
    );
  }

  deleteOfRuns(runIds: readonly string[], limit: number): Promise<number> {
    const due = this.rows.values().filter((item) => runIds.includes(item.runId)).slice(0, limit);
    for (const item of due) this.rows.delete(keyOf(item.runId, item.zendeskId));
    return Promise.resolve(due.length);
  }

  any(): Promise<boolean> {
    return Promise.resolve(this.rows.values().length > 0);
  }
}
