import type { AutomationRuleRun, AutomationRuleRunLog, AutomationTicketTally } from '../../src/automations/domain/automation-rule-run.js';
import type { AutomationTimeRuleApplication, AutomationTimeRuleApplications } from '../../src/automations/domain/automation-time-rule-application.js';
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

  async lastRanAtOf(ruleIds: readonly string[]): Promise<ReadonlyMap<string, Date>> {
    const newest = await Promise.all(ruleIds.map((ruleId) => this.pageOf(ruleId, { limit: 1 })));
    return new Map(newest.flat().map((run) => [run.ruleId, run.ranAt]));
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

/** Same contract as the Mongo store: one application per rule and ticket, the first id kept. */
export class InMemoryAutomationTimeRuleApplications implements AutomationTimeRuleApplications {
  private readonly rows = new TenantRows<AutomationTimeRuleApplication>();

  remember(application: AutomationTimeRuleApplication): Promise<void> {
    // canonical ids, as the Mongo store keeps them through toBinary, so appliedTo, ofTicket and forget find them by any letter case
    const canonical = (id: string): string => canonicalUuid(id) ?? id;
    const ruleId = canonical(application.ruleId);
    const ticketId = canonical(application.ticketId);
    const key = `${ruleId}:${ticketId}`;
    const kept = this.rows.get(key);
    this.rows.set(key, { ...structuredClone(application), ruleId, ticketId, id: kept?.id ?? canonical(application.id), productId: kept?.productId ?? canonical(application.productId) });
    return Promise.resolve();
  }

  appliedTo(ruleId: string, ticketIds: readonly string[]): Promise<ReadonlyMap<string, Date>> {
    const rule = canonicalUuid(ruleId);
    const found = new Map<string, Date>();
    for (const raw of ticketIds) {
      const ticket = canonicalUuid(raw);
      const row = rule === undefined || ticket === undefined ? undefined : this.rows.get(`${rule}:${ticket}`);
      if (row !== undefined) found.set(row.ticketId, new Date(row.statusEnteredAt));
    }
    return Promise.resolve(found);
  }

  ofRule(ruleId: string, limit: number, after?: string): Promise<AutomationTimeRuleApplication[]> {
    const rule = canonicalUuid(ruleId);
    const from = after === undefined ? '' : canonicalUuid(after);
    if (rule === undefined || from === undefined) return Promise.resolve([]);
    const rows = this.rows.values().filter((row) => row.ruleId === rule && row.ticketId > from);
    return Promise.resolve(rows.sort((a, b) => a.ticketId.localeCompare(b.ticketId)).slice(0, limit).map((row) => structuredClone(row)));
  }

  ofTicket(ticketId: string): Promise<AutomationTimeRuleApplication[]> {
    const ticket = canonicalUuid(ticketId);
    return Promise.resolve(this.rows.values().filter((row) => row.ticketId === ticket).map((row) => structuredClone(row)));
  }

  forget(ruleId: string, ticketId: string, statusEnteredAt: Date): Promise<void> {
    const key = `${canonicalUuid(ruleId) ?? ruleId}:${canonicalUuid(ticketId) ?? ticketId}`;
    if (this.rows.get(key)?.statusEnteredAt.getTime() === statusEnteredAt.getTime()) this.rows.delete(key);
    return Promise.resolve();
  }

  forgetRule(ruleId: string): Promise<void> {
    const rule = canonicalUuid(ruleId);
    for (const row of this.rows.values().filter((kept) => kept.ruleId === rule)) this.rows.delete(`${row.ruleId}:${row.ticketId}`);
    return Promise.resolve();
  }

  all(): AutomationTimeRuleApplication[] {
    return this.rows.values().map((row) => structuredClone(row));
  }
}
