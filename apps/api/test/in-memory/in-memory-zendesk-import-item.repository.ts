import type {
  CollectedZendeskTicket,
  ZendeskImportItem,
  ZendeskImportItemRepository,
  ZendeskImportItemResult,
} from '../../src/ticketing/application/ports/zendesk-import-item.repository.js';
import { testTenants } from '../support/tenant.js';
import { TenantRows } from './tenant-rows.js';

/** Unique per organization, run and Zendesk id, as the Mongo index (the rows themselves are kept apart by tenant too). */
const keyOf = (runId: string, zendeskId: string): string => `${testTenants.current()}:${runId}:${zendeskId}`;
const byCreation = (a: ZendeskImportItem, b: ZendeskImportItem): number => a.createdAt.getTime() - b.createdAt.getTime() || Number(a.zendeskId) - Number(b.zendeskId);
const copy = (item: ZendeskImportItem): ZendeskImportItem => ({ ...item, createdAt: new Date(item.createdAt), attachmentsSkipped: item.attachmentsSkipped.map((file) => ({ ...file })) });

/** Same contract as the Mongo repository: one item per run and Zendesk id, oldest first. */
export class InMemoryZendeskImportItemRepository implements ZendeskImportItemRepository {
  private readonly rows = new TenantRows<ZendeskImportItem>();

  addCollected(runId: string, tickets: readonly CollectedZendeskTicket[]): Promise<readonly CollectedZendeskTicket[]> {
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
}
