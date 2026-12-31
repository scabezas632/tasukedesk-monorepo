import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { NoticeNames } from '../../domain/agent-notification.js';

export const AGENT_NOTIFICATIONS_COLLECTION = 'agent_notifications';

/**
 * One personal notice of one agent (SP-17). Ids are BSON UUIDs; nothing a customer or an agent wrote is kept (golden rule 7), only a rule's notice text and the title of a
 * bulletin, which the customers read.
 */
export interface AgentNotificationDoc {
  _id: Binary;
  tenantId: Binary;
  recipientId: Binary;
  kind: string;
  /** `null` only on an account notice (`AGENT_RENAMED`, ADR-0102 §3.6), with `ticketNumber` and `productId`. */
  ticketId: Binary | null;
  ticketNumber: string | null;
  productId: Binary | null;
  /** The customer clock of an SLA notice (ADR-0058 §5); absent or null for the other kinds, and on notices stored before them. */
  slaClock?: string | null;
  /** ADR-0140 §4: when the level clock of an escalation SLA notice is (or was) due; absent or null for the other kinds, and on notices stored before it. */
  slaDueAt?: Date | null;
  /** The bounce code of a `REPLY_BOUNCED` notice (ADR-0061 §7); absent or null for the other kinds, and on notices stored before it. */
  bounceCode?: string | null;
  /** The rule of an `AUTOMATION_NOTICE` (ADR-0085 §3) and the text its admin wrote: configuration, never a customer's words. Absent or null otherwise. */
  automation?: { ruleId: Binary; ruleName: string; text: string } | null;
  satisfactionRating?: number | null;
  satisfactionScale?: string | null;
  /** ADR-0102 §3.6: where the name of an `AGENT_RENAMED` notice came from (a provider slug, `null` for an admin). Absent or null otherwise. */
  rename?: { provider: string | null } | null;
  /** ADR-0102 §2.10: why an administrator removed the image of an `AGENT_AVATAR_REMOVED` notice (a closed set). Absent or null otherwise. */
  avatarRemoval?: { reason: string } | null;
  /** ADR-0140 §2: what a `SUBSCRIPTION_TICKET` notice follows (a contact or company id, never a name) and why. Absent or null otherwise. */
  subscription?: { target: string; targetId: Binary; reason: string } | null;
  /** ADR-0154 §2: the origin ticket of an `INTERNAL_REQUEST_ORIGIN_ENDED` notice (its number, its product id) and the state it ended in (a closed set). Absent or null otherwise. */
  originEnded?: { ticketNumber: string; productId: Binary; state: string } | null;
  /** ADR-0173 §2: the bulletin of a `MAINTENANCE_DUE` notice, its title and the moment it waits for (a closed set). Absent or null otherwise. */
  maintenance?: { bulletinId: Binary; title: string; moment: string } | null;
  /** ADR-0173 §6: the draft of an `INCIDENT_DRAFTED` notice, and what fails as the customers call it. Absent or null otherwise. */
  incident?: { bulletinId: Binary; components: NoticeNames; groups: NoticeNames; since: Date } | null;
  /** ADR-0191 §1: the request of a `PERSONAL_DATA_REQUEST_DUE` notice, its number and its deadline; never who asked. Absent or null otherwise. */
  personalDataRequest?: { requestId: Binary; number: string; dueOn: string } | null;
  /** ADR-0191 §4: the request of a `PERSONAL_DATA_ERASURE` notice, its number and how its erasure is (a closed set); never whose it is. Absent or null otherwise. */
  personalDataErasure?: { requestId: Binary; number: string; outcome: string } | null;
  sourceEventId: Binary;
  createdAt: Date;
  readAt: Date | null;
  /** `createdAt` plus the retention (90 days): the TTL index removes the notice then, read or not. */
  expiresAt: Date;
}

export const AgentNotificationSchema = new Schema<AgentNotificationDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    recipientId: { type: Schema.Types.UUID, required: true },
    kind: { type: String, required: true },
    ticketId: { type: Schema.Types.UUID, required: false, default: null },
    ticketNumber: { type: String, required: false, default: null },
    productId: { type: Schema.Types.UUID, required: false, default: null },
    slaClock: { type: String, required: false, default: null },
    slaDueAt: { type: Date, required: false, default: null },
    bounceCode: { type: String, required: false, default: null },
    automation: { type: Schema.Types.Mixed, required: false, default: null },
    satisfactionRating: { type: Number, required: false, default: null },
    satisfactionScale: { type: String, required: false, default: null },
    rename: { type: Schema.Types.Mixed, required: false, default: null },
    avatarRemoval: { type: Schema.Types.Mixed, required: false, default: null },
    subscription: { type: Schema.Types.Mixed, required: false, default: null },
    originEnded: { type: Schema.Types.Mixed, required: false, default: null },
    maintenance: { type: Schema.Types.Mixed, required: false, default: null },
    incident: { type: Schema.Types.Mixed, required: false, default: null },
    personalDataRequest: { type: Schema.Types.Mixed, required: false, default: null },
    personalDataErasure: { type: Schema.Types.Mixed, required: false, default: null },
    sourceEventId: { type: Schema.Types.UUID, required: true },
    createdAt: { type: Date, required: true },
    readAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { collection: AGENT_NOTIFICATIONS_COLLECTION, versionKey: false, timestamps: false },
);

// One notice per recipient and event: the key of the idempotent insert, next to the inbox of the handler.
AgentNotificationSchema.index({ tenantId: 1, recipientId: 1, sourceEventId: 1 }, { unique: true });
// The bell's list: the recipient's notices, newest first by id (keyset on _id).
AgentNotificationSchema.index({ tenantId: 1, recipientId: 1, _id: -1 });
// The unread count: the recipient's unread notices by ticket (null readAt is an equality the index serves).
AgentNotificationSchema.index({ tenantId: 1, recipientId: 1, readAt: 1, ticketId: 1 });
// The account notices (ADR-0102 §3.6): the recipient's notices without a ticket, newest first; the bell's list index would scan every ticket notice to find them.
AgentNotificationSchema.index({ tenantId: 1, recipientId: 1, ticketId: 1, _id: -1 });
// Retention: a TTL index must be single-field (MongoDB).
AgentNotificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
