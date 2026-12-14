import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AutomationActionRun, AutomationRuleRun, AutomationRuleRunLog, AutomationTicketTally } from '../../domain/automation-rule-run.js';
import type { AutomationEvent } from '../../domain/automation-rule.js';
import type { AutomationRuleRunDoc, AutomationTicketTallyDoc } from './automation-rule-run.schema.js';

const runOf = (doc: AutomationRuleRunDoc): AutomationRuleRun => ({
  id: fromBinary(doc._id),
  ruleId: fromBinary(doc.ruleId),
  productId: fromBinary(doc.productId),
  ticketId: fromBinary(doc.ticketId),
  event: (doc.event ?? null) as AutomationEvent | null,
  triggerEventId: fromBinary(doc.triggerEventId),
  ranAt: new Date(doc.ranAt),
  actions: doc.actions.map(
    (action) =>
      ({
        type: action.type,
        outcome: action.outcome,
        ...(action.code === undefined || action.code === null ? {} : { code: action.code }),
        ...(action.change === undefined || action.change === null ? {} : { change: { from: action.change.from ?? null, to: action.change.to ?? null } }),
      }) as AutomationActionRun,
  ),
});

/** `automation_rule_runs` behind the tenant chokepoint: an upsert by rule and trigger event, so recording a run again changes nothing. */
export class MongoAutomationRuleRunLog implements AutomationRuleRunLog {
  constructor(private readonly runs: TenantScopedCollection<AutomationRuleRunDoc>) {}

  async record(run: AutomationRuleRun): Promise<void> {
    const actions = run.actions.map((action) => ({ type: action.type, outcome: action.outcome, ...(action.code === undefined ? {} : { code: action.code }), ...(action.change === undefined ? {} : { change: { from: action.change.from, to: action.change.to } }) }));
    await this.runs.updateOne(
      { ruleId: toBinary(run.ruleId), triggerEventId: toBinary(run.triggerEventId) },
      { $setOnInsert: { _id: toBinary(run.id), productId: toBinary(run.productId), ticketId: toBinary(run.ticketId), event: run.event, ranAt: run.ranAt, actions } },
      { upsert: true },
    );
  }

  async pageOf(ruleId: string, page: { readonly limit: number; readonly after?: string }): Promise<AutomationRuleRun[]> {
    const rule = canonicalUuid(ruleId);
    if (rule === undefined) return [];
    const after = page.after === undefined ? undefined : canonicalUuid(page.after);
    if (page.after !== undefined && after === undefined) return [];
    // The driver collection: Mongoose cannot compare BSON UUIDs with `$lt`.
    const filter = { ruleId: toBinary(rule), ...(after === undefined ? {} : { _id: { $lt: toBinary(after) } }) };
    return (await this.runs.driver.find(filter, { sort: { _id: -1 }, limit: page.limit })).map(runOf);
  }

  /** The first entry of each rule in the index of its history: one bounded read per rule, whatever its number of runs. */
  async lastRanAtOf(ruleIds: readonly string[]): Promise<ReadonlyMap<string, Date>> {
    const newest = await Promise.all([...new Set(ruleIds)].map((ruleId) => this.pageOf(ruleId, { limit: 1 })));
    return new Map(newest.flat().map((run) => [run.ruleId, run.ranAt]));
  }
}

/** `automation_ticket_tallies` behind the tenant chokepoint: one `$inc` per change key, inside the inbox of the event that made it. */
export class MongoAutomationTicketTally implements AutomationTicketTally {
  constructor(private readonly tallies: TenantScopedCollection<AutomationTicketTallyDoc>) {}

  async changesOf(ticketId: string): Promise<number> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return 0;
    return (await this.tallies.findOne({ _id: toBinary(id) }))?.changes ?? 0;
  }

  async add(ticketId: string, productId: string, changeKey: string, at: Date): Promise<number> {
    const id = canonicalUuid(ticketId);
    const product = canonicalUuid(productId);
    if (id === undefined || product === undefined) throw new Error('A tally counts the changes of a ticket by its id'); // the engine passes ids it read
    // Read first, inside the inbox transaction: a key counted already answers its total and writes nothing (an upsert on a filter that excludes the key would
    // insert a second document for the ticket, a duplicate key that aborts the transaction).
    const current = await this.tallies.findOne({ _id: toBinary(id) });
    if (current !== null && (current.keys ?? []).includes(changeKey)) return current.changes;
    const doc = await this.tallies.findOneAndUpdate({ _id: toBinary(id) }, { $inc: { changes: 1 }, $push: { keys: changeKey }, $set: { updatedAt: at }, $setOnInsert: { productId: toBinary(product) } }, { upsert: true });
    if (doc === null) throw new Error(`The tally of the ticket ${id} was not written`); // an upsert always answers the document after it
    return doc.changes;
  }
}
