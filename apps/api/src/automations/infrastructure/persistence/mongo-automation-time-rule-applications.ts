import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AutomationTimeRuleApplication, AutomationTimeRuleApplications } from '../../domain/automation-time-rule-application.js';
import type { AutomationTimeRuleApplicationDoc } from './automation-time-rule-application.schema.js';

const applicationOf = (doc: AutomationTimeRuleApplicationDoc): AutomationTimeRuleApplication => ({
  id: fromBinary(doc._id),
  ruleId: fromBinary(doc.ruleId),
  productId: fromBinary(doc.productId),
  ticketId: fromBinary(doc.ticketId),
  statusEnteredAt: new Date(doc.statusEnteredAt),
  appliedAt: new Date(doc.appliedAt),
});

/** `automation_time_rule_applications` behind the tenant chokepoint: an upsert per rule and ticket, inside the unit of work of the application. */
export class MongoAutomationTimeRuleApplications implements AutomationTimeRuleApplications {
  constructor(private readonly applications: TenantScopedCollection<AutomationTimeRuleApplicationDoc>) {}

  async remember(application: AutomationTimeRuleApplication): Promise<void> {
    await this.applications.updateOne(
      { ruleId: toBinary(application.ruleId), ticketId: toBinary(application.ticketId) },
      { $set: { statusEnteredAt: application.statusEnteredAt, appliedAt: application.appliedAt }, $setOnInsert: { _id: toBinary(application.id), productId: toBinary(application.productId) } },
      { upsert: true },
    );
  }

  async appliedTo(ruleId: string, ticketIds: readonly string[]): Promise<ReadonlyMap<string, Date>> {
    const rule = canonicalUuid(ruleId);
    const tickets = ticketIds.flatMap((id) => {
      const canonical = canonicalUuid(id);
      return canonical === undefined ? [] : [toBinary(canonical)];
    });
    if (rule === undefined || tickets.length === 0) return new Map();
    const docs = await this.applications.find({ ruleId: toBinary(rule), ticketId: { $in: tickets } });
    return new Map(docs.map((doc) => [fromBinary(doc.ticketId), new Date(doc.statusEnteredAt)]));
  }

  /** On the unique `{tenantId, ruleId, ticketId}` index: the binary order of the ids is the order of their canonical text. */
  async ofRule(ruleId: string, limit: number, after?: string): Promise<AutomationTimeRuleApplication[]> {
    const rule = canonicalUuid(ruleId);
    const from = after === undefined ? undefined : canonicalUuid(after);
    if (rule === undefined || (after !== undefined && from === undefined)) return [];
    // The driver collection: Mongoose cannot compare BSON UUIDs with `$gt`.
    const filter = from === undefined ? { ruleId: toBinary(rule) } : { ruleId: toBinary(rule), ticketId: { $gt: toBinary(from) } };
    return (await this.applications.driver.find(filter, { sort: { ticketId: 1 }, limit })).map(applicationOf);
  }

  async ofTicket(ticketId: string): Promise<AutomationTimeRuleApplication[]> {
    const ticket = canonicalUuid(ticketId);
    if (ticket === undefined) return [];
    return (await this.applications.find({ ticketId: toBinary(ticket) })).map(applicationOf);
  }

  async forget(ruleId: string, ticketId: string, statusEnteredAt: Date): Promise<void> {
    const rule = canonicalUuid(ruleId);
    const ticket = canonicalUuid(ticketId);
    if (rule === undefined || ticket === undefined) return;
    await this.applications.deleteOne({ ruleId: toBinary(rule), ticketId: toBinary(ticket), statusEnteredAt });
  }

  async forgetRule(ruleId: string): Promise<void> {
    const rule = canonicalUuid(ruleId);
    if (rule === undefined) return;
    await this.applications.deleteMany({ ruleId: toBinary(rule) });
  }
}
