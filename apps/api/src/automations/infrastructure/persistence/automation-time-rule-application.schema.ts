import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const AUTOMATION_TIME_RULE_APPLICATIONS_COLLECTION = 'automation_time_rule_applications';

/**
 * A rule by time applied to a ticket during one stay of the ticket in its status (ADR-0085 §4, «sin repetirse»): ids and instants only. At most one per rule
 * and ticket; forgotten when a change of the ticket makes the rule's condition stop holding, which re-arms the rule for it.
 */
export interface AutomationTimeRuleApplicationDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ruleId: Binary;
  productId: Binary;
  ticketId: Binary;
  /** When the ticket had entered the status it was in when the rule applied (`statusChangedAt`). */
  statusEnteredAt: Date;
  appliedAt: Date;
}

export const AutomationTimeRuleApplicationSchema = new Schema<AutomationTimeRuleApplicationDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ruleId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    statusEnteredAt: { type: Date, required: true },
    appliedAt: { type: Date, required: true },
  },
  { collection: AUTOMATION_TIME_RULE_APPLICATIONS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index starts with the tenant (ADR-0030). One application per rule and ticket (the hourly check asks for a page of tickets of one rule), and the
// applications of one ticket (the re-arm on each change of the ticket).
AutomationTimeRuleApplicationSchema.index({ tenantId: 1, ruleId: 1, ticketId: 1 }, { unique: true });
AutomationTimeRuleApplicationSchema.index({ tenantId: 1, ticketId: 1 });
