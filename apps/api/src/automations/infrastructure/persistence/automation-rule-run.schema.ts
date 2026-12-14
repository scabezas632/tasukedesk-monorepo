import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const AUTOMATION_RULE_RUNS_COLLECTION = 'automation_rule_runs';
export const AUTOMATION_TICKET_TALLIES_COLLECTION = 'automation_ticket_tallies';

/** How long the history of a rule keeps a run (decision of 2026-10-24): then MongoDB deletes it (the TTL index on `ranAt`). */
export const AUTOMATION_RULE_RUN_RETENTION_DAYS = 90;

/**
 * One application of a rule to a ticket (ADR-0085 §7): ids, closed sets and codes only (golden rule 7). Unique per rule and trigger event, so a run is kept
 * once whatever handles the event again. Kept `AUTOMATION_RULE_RUN_RETENTION_DAYS` days after it ran.
 */
export interface AutomationRuleRunDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ruleId: Binary;
  productId: Binary;
  ticketId: Binary;
  /** The event the rule ran on; `null` for a rule by time (the hourly check, ADR-0085 §4). */
  event: string | null;
  triggerEventId: Binary;
  ranAt: Date;
  /** `change` (ADR-0148 §1): the ids or codes a field action went from and to; the runs logged before it have none. */
  actions: Array<{ type: string; outcome: string; code?: string; change?: { from: string | null; to: string | null } }>;
}

export const AutomationRuleRunSchema = new Schema<AutomationRuleRunDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ruleId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    event: { type: String, required: false, default: null },
    triggerEventId: { type: Schema.Types.UUID, required: true },
    ranAt: { type: Date, required: true },
    actions: { type: Schema.Types.Mixed, required: true }, // a closed shape the engine writes: `{ type, outcome, code?, change? }` per action
  },
  { collection: AUTOMATION_RULE_RUNS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index starts with the tenant (ADR-0030). The history of a rule, newest first (keyset on the UUIDv7 id), and one run per rule and event.
AutomationRuleRunSchema.index({ tenantId: 1, ruleId: 1, _id: -1 });
AutomationRuleRunSchema.index({ tenantId: 1, ruleId: 1, triggerEventId: 1 }, { unique: true });
// The retention of the history (decision of 2026-10-24): a TTL index must be single-field (MongoDB), so it does not lead with the tenant. MongoDB's monitor
// deletes a run within about a minute after `ranAt` plus 90 days.
AutomationRuleRunSchema.index({ ranAt: 1 }, { expireAfterSeconds: AUTOMATION_RULE_RUN_RETENTION_DAYS * 86_400 });

/** The automatic changes of one ticket (ADR-0085 §4): `_id` is the ticket id, apart from the ticket so that counting never touches its version. */
export interface AutomationTicketTallyDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  changes: number;
  /** The changes counted, by key (`changeKeyOf`): at most the limit of a ticket, so the list stays small. */
  keys?: string[];
  updatedAt: Date;
}

export const AutomationTicketTallySchema = new Schema<AutomationTicketTallyDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    changes: { type: Number, required: true },
    keys: { type: [String], default: [] },
    updatedAt: { type: Date, required: true },
  },
  { collection: AUTOMATION_TICKET_TALLIES_COLLECTION, versionKey: false, timestamps: false },
);
