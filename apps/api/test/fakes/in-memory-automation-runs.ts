import type { AutomationRuleRun, AutomationRuleRunLog, AutomationTicketTally } from '../../src/automations/domain/automation-rule-run.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

/** Same contract as the Mongo log: one run per rule and trigger event, newest first by id. */
export class InMemoryAutomationRuleRunLog implements AutomationRuleRunLog {
  private readonly rows = new TenantRows<AutomationRuleRun>();

  record(run: AutomationRuleRun): Promise<void> {
    if (!this.rows.values().some((row) => row.ruleId === run.ruleId && row.triggerEventId === run.triggerEventId)) this.rows.set(run.id, structuredClone(run));
    return Promise.resolve();
  }

  pageOf(ruleId: string, page: { readonly limit: number; readonly after?: string }): Promise<AutomationRuleRun[]> {
    const rule = canonicalUuid(ruleId);
    const after = page.after === undefined ? undefined : canonicalUuid(page.after);
    const rows = this.rows
      .values()
      .filter((row) => row.ruleId === rule && (after === undefined || row.id < after))
      .sort((a, b) => (a.id < b.id ? 1 : -1));
    return Promise.resolve(rows.slice(0, page.limit).map((row) => structuredClone(row)));
  }

  all(): AutomationRuleRun[] {
    return this.rows.values().map((row) => structuredClone(row));
  }
}

/** Same contract as the Mongo tally: a count per ticket, apart from the ticket. */
export class InMemoryAutomationTicketTally implements AutomationTicketTally {
  private readonly rows = new TenantRows<{ productId: string; changes: number; keys: string[] }>();

  changesOf(ticketId: string): Promise<number> {
    const id = canonicalUuid(ticketId);
    return Promise.resolve(id === undefined ? 0 : (this.rows.get(id)?.changes ?? 0));
  }

  add(ticketId: string, productId: string, changeKey: string): Promise<number> {
    const id = canonicalUuid(ticketId) ?? ticketId;
    const row = this.rows.get(id) ?? { productId, changes: 0, keys: [] };
    if (row.keys.includes(changeKey)) return Promise.resolve(row.changes);
    const next = { productId, changes: row.changes + 1, keys: [...row.keys, changeKey] };
    this.rows.set(id, next);
    return Promise.resolve(next.changes);
  }

  /** Sets a count, for a test that starts near the limit. */
  seed(ticketId: string, productId: string, changes: number): void {
    this.rows.set(ticketId, { productId, changes, keys: [] });
  }
}
