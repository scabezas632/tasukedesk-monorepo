import { isSatisfactionScale, SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AccountNoticeRow, AgentNotificationPageCriteria, AgentNotificationReader, AgentNotificationRow } from '../../application/ports/agent-notification.reader.js';
import { AVATAR_REMOVAL_NOTICE_REASONS, MAINTENANCE_NOTICE_MOMENTS, NOTIFICATION_BOUNCE_CODES, ORIGIN_ENDED_NOTICE_STATES, NOTIFICATION_SLA_CLOCKS, SUBSCRIPTION_NOTICE_REASONS } from '../../domain/agent-notification.js';
import type { AgentNotification, AvatarRemovalNoticeReason, IncidentNoticeFacts, MaintenanceNoticeFacts, MaintenanceNoticeMoment, NotificationBounceCode, NotificationKind, NotificationSlaClock, OriginEndedNoticeFacts, OriginEndedNoticeState, PersonalDataErasureNoticeFacts, PersonalDataErasureNoticeOutcome, PersonalDataRequestNoticeFacts, SubscriptionNoticeFacts, SubscriptionNoticeReason } from '../../domain/agent-notification.js';
import type { AgentNotificationRepository } from '../../domain/agent-notification.repository.js';
import type { AgentNotificationDoc } from './agent-notification.schema.js';

/** How many unread notices `unreadTicketIds` reads per ticket it may answer: an agent rarely has more unread notices of one ticket. */
const UNREAD_SCAN_FACTOR = 5;

/**
 * The scale of a low-rating notice. Notices stored before `satisfactionScale` existed lack it; a rating of 0 only exists on THUMBS, so such a notice still reads
 * as «bad» instead of the number 0. Any other legacy rating stays without a scale (the bell shows the number).
 */
const scaleOf = (doc: AgentNotificationDoc): { readonly satisfactionScale?: SatisfactionScale } => {
  if (doc.satisfactionScale != null) return isSatisfactionScale(doc.satisfactionScale) ? { satisfactionScale: doc.satisfactionScale } : {};
  return doc.kind === 'SATISFACTION_LOW_RATING' && doc.satisfactionRating === 0 ? { satisfactionScale: SatisfactionScale.THUMBS } : {};
};

/** The reason of an `AGENT_AVATAR_REMOVED` notice, when it is one of the closed set; a stray value reads as no reason, never as text to show. */
const avatarRemovalOf = (doc: AgentNotificationDoc): { readonly avatarRemoval?: { readonly reason: AvatarRemovalNoticeReason } } =>
  doc.avatarRemoval != null && AVATAR_REMOVAL_NOTICE_REASONS.includes(doc.avatarRemoval.reason as AvatarRemovalNoticeReason)
    ? { avatarRemoval: { reason: doc.avatarRemoval.reason as AvatarRemovalNoticeReason } }
    : {};

/** What a `SUBSCRIPTION_TICKET` notice follows, when it is a closed value of each field; a stray one reads as nothing, never as text to show. */
const subscriptionOf = (doc: AgentNotificationDoc): { readonly subscription?: SubscriptionNoticeFacts } => {
  const stored = doc.subscription;
  if (stored == null || (stored.target !== 'CONTACT' && stored.target !== 'COMPANY') || !SUBSCRIPTION_NOTICE_REASONS.includes(stored.reason as SubscriptionNoticeReason)) return {};
  return { subscription: { target: stored.target, targetId: fromBinary(stored.targetId), reason: stored.reason as SubscriptionNoticeReason } };
};

/** How the origin ticket of an `INTERNAL_REQUEST_ORIGIN_ENDED` notice ended, when its state is one of the closed set; a stray one reads as nothing, never as text to show. */
const originEndedOf = (doc: AgentNotificationDoc): { readonly originEnded?: OriginEndedNoticeFacts } => {
  const stored = doc.originEnded;
  if (stored == null || !ORIGIN_ENDED_NOTICE_STATES.includes(stored.state as OriginEndedNoticeState)) return {};
  return { originEnded: { ticketNumber: stored.ticketNumber, productId: fromBinary(stored.productId), state: stored.state as OriginEndedNoticeState } };
};

/** The maintenance of a `MAINTENANCE_DUE` notice, when its moment is one of the closed set. */
const maintenanceOf = ({ maintenance: stored }: AgentNotificationDoc): { readonly maintenance?: MaintenanceNoticeFacts } =>
  stored == null || !MAINTENANCE_NOTICE_MOMENTS.includes(stored.moment as MaintenanceNoticeMoment)
    ? {}
    : { maintenance: { bulletinId: fromBinary(stored.bulletinId), title: stored.title, moment: stored.moment as MaintenanceNoticeMoment } };

const incidentOf = ({ incident: stored }: AgentNotificationDoc): { readonly incident?: IncidentNoticeFacts } =>
  stored == null ? {} : { incident: { bulletinId: fromBinary(stored.bulletinId), components: stored.components, groups: stored.groups, since: stored.since } };

const personalDataRequestOf = ({ personalDataRequest: stored }: AgentNotificationDoc): { readonly personalDataRequest?: PersonalDataRequestNoticeFacts } =>
  stored == null ? {} : { personalDataRequest: { requestId: fromBinary(stored.requestId), number: stored.number, dueOn: stored.dueOn } };
const personalDataErasureOf = ({ personalDataErasure: stored }: AgentNotificationDoc): { readonly personalDataErasure?: PersonalDataErasureNoticeFacts } =>
  stored == null ? {} : { personalDataErasure: { requestId: fromBinary(stored.requestId), number: stored.number, outcome: stored.outcome as PersonalDataErasureNoticeOutcome } };

const toDomain = (doc: AgentNotificationDoc): AgentNotification => ({
  id: fromBinary(doc._id),
  recipientId: fromBinary(doc.recipientId),
  kind: doc.kind as NotificationKind, // written from a NotificationKind
  ticketId: doc.ticketId == null ? null : fromBinary(doc.ticketId),
  ticketNumber: doc.ticketNumber ?? null,
  productId: doc.productId == null ? null : fromBinary(doc.productId),
  slaClock: NOTIFICATION_SLA_CLOCKS.includes(doc.slaClock as NotificationSlaClock) ? (doc.slaClock as NotificationSlaClock) : null,
  slaDueAt: doc.slaDueAt ?? null,
  bounceCode: NOTIFICATION_BOUNCE_CODES.includes(doc.bounceCode as NotificationBounceCode) ? (doc.bounceCode as NotificationBounceCode) : null,
  ...(doc.automation === undefined || doc.automation === null ? {} : { automation: { ruleId: fromBinary(doc.automation.ruleId), ruleName: doc.automation.ruleName, text: doc.automation.text } }),
  satisfactionRating: doc.satisfactionRating ?? null,
  ...scaleOf(doc),
  ...(doc.rename == null ? {} : { rename: { provider: doc.rename.provider ?? null } }),
  ...avatarRemovalOf(doc),
  ...subscriptionOf(doc),
  ...originEndedOf(doc),
  ...maintenanceOf(doc),
  ...incidentOf(doc),
  ...personalDataRequestOf(doc),
  ...personalDataErasureOf(doc),
  sourceEventId: fromBinary(doc.sourceEventId),
  createdAt: doc.createdAt,
  readAt: doc.readAt ?? null,
  expiresAt: doc.expiresAt,
});

/**
 * The rows of the bell are notices of tickets: an account notice (`AGENT_RENAMED`, `AGENT_AVATAR_REMOVED`, `MAINTENANCE_DUE`, `INCIDENT_DRAFTED`, `PERSONAL_DATA_REQUEST_DUE`, `PERSONAL_DATA_ERASURE`) has none, and `/v1/me/notifications` cannot
 * carry it (its ticket fields are required there), so every read of the bell filters it out (`ON_A_TICKET`) and this never sees one. `/v1/me/account-notices` reads those (`WITHOUT_A_TICKET`).
 */
const ON_A_TICKET = { ticketId: { $ne: null } } as const;
const WITHOUT_A_TICKET = { ticketId: null } as const;

const accountRowOf = (doc: AgentNotificationDoc): AccountNoticeRow => {
  const { id, kind, rename, avatarRemoval, maintenance, incident, personalDataRequest, personalDataErasure, createdAt, readAt } = toDomain(doc);
  return { id, kind, rename: rename ?? null, avatarRemoval: avatarRemoval ?? null, ...(maintenance == null ? {} : { maintenance }), ...(incident == null ? {} : { incident }), ...(personalDataRequest == null ? {} : { personalDataRequest }), ...(personalDataErasure == null ? {} : { personalDataErasure }), createdAt, readAt };
};

const rowOf = (doc: AgentNotificationDoc): AgentNotificationRow => {
  const { id, kind, ticketId, ticketNumber, productId, slaClock, bounceCode, automation, satisfactionRating, satisfactionScale, subscription, originEnded, createdAt, readAt } = toDomain(doc);
  if (ticketId === null || ticketNumber === null || productId === null) throw new Error('A notice without a ticket reached the rows of the bell');
  return { id, kind, ticketId, ticketNumber, productId, slaClock, bounceCode, automation: automation ?? null, satisfactionRating, ...(satisfactionScale == null ? {} : { satisfactionScale }), ...(subscription === undefined || subscription === null ? {} : { subscription }), ...(originEnded == null ? {} : { originEnded }), createdAt, readAt };
};

/** Every value of a filter is an id the use case canonicalized; one that is not (a bug or a stray value) matches nothing instead of throwing in BSON. */
const binaryOf = (value: string) => {
  const id = canonicalUuid(value);
  return id === undefined ? undefined : toBinary(id);
};

/**
 * The personal notices in MongoDB (`agent_notifications`), always through the tenant chokepoint (ADR-0030). Writes join the ambient transaction: the handler's
 * inbox transaction, so a notice and the inbox row of its event commit together. The page goes through the driver collection: Mongoose cannot compare a BSON UUID
 * with `$lt`, and the keyset needs it on `_id`.
 */
export class MongoAgentNotifications implements AgentNotificationRepository, AgentNotificationReader {
  constructor(private readonly notices: TenantScopedCollection<AgentNotificationDoc>) {}

  async add(notice: AgentNotification): Promise<boolean> {
    // Upsert on (recipient, event): the unique index makes a concurrent duplicate fail, and the handler's retry then matches and inserts nothing.
    const result = await this.notices.updateOne(
      { recipientId: toBinary(notice.recipientId), sourceEventId: toBinary(notice.sourceEventId) },
      {
        $setOnInsert: {
          _id: toBinary(notice.id),
          kind: notice.kind,
          ticketId: notice.ticketId === null ? null : toBinary(notice.ticketId),
          ticketNumber: notice.ticketNumber,
          productId: notice.productId === null ? null : toBinary(notice.productId),
          slaClock: notice.slaClock,
          slaDueAt: notice.slaDueAt ?? null,
          bounceCode: notice.bounceCode,
          automation: notice.automation === undefined || notice.automation === null ? null : { ruleId: toBinary(notice.automation.ruleId), ruleName: notice.automation.ruleName, text: notice.automation.text },
          satisfactionRating: notice.satisfactionRating,
          satisfactionScale: notice.satisfactionScale ?? null,
          rename: notice.rename === undefined || notice.rename === null ? null : { provider: notice.rename.provider },
          avatarRemoval: notice.avatarRemoval === undefined || notice.avatarRemoval === null ? null : { reason: notice.avatarRemoval.reason },
          subscription: notice.subscription === undefined || notice.subscription === null ? null : { target: notice.subscription.target, targetId: toBinary(notice.subscription.targetId), reason: notice.subscription.reason },
          originEnded: notice.originEnded == null ? null : { ticketNumber: notice.originEnded.ticketNumber, productId: toBinary(notice.originEnded.productId), state: notice.originEnded.state },
          maintenance: notice.maintenance == null ? null : { ...notice.maintenance, bulletinId: toBinary(notice.maintenance.bulletinId) },
          incident: notice.incident == null ? null : { ...notice.incident, bulletinId: toBinary(notice.incident.bulletinId) },
          personalDataRequest: notice.personalDataRequest == null ? null : { ...notice.personalDataRequest, requestId: toBinary(notice.personalDataRequest.requestId) },
          personalDataErasure: notice.personalDataErasure == null ? null : { ...notice.personalDataErasure, requestId: toBinary(notice.personalDataErasure.requestId) },
          createdAt: notice.createdAt,
          readAt: notice.readAt,
          expiresAt: notice.expiresAt,
        },
      },
      { upsert: true },
    );
    // No match means the upsert inserted: a notice of that recipient and event that already existed is matched and left as it was.
    return result.matchedCount === 0;
  }

  async findOf(recipientId: string, id: string): Promise<Option<AgentNotification>> {
    const [recipient, notice] = [binaryOf(recipientId), binaryOf(id)];
    if (recipient === undefined || notice === undefined) return None;
    const doc = await this.notices.findOne({ _id: notice, recipientId: recipient });
    return doc === null ? None : Some(toDomain(doc));
  }

  async markRead(recipientId: string, id: string, at: Date): Promise<void> {
    const [recipient, notice] = [binaryOf(recipientId), binaryOf(id)];
    if (recipient === undefined || notice === undefined) return;
    await this.notices.updateOne({ _id: notice, recipientId: recipient, readAt: null }, { $set: { readAt: at } });
  }

  async markAllRead(recipientId: string, at: Date): Promise<void> {
    const recipient = binaryOf(recipientId);
    if (recipient === undefined) return;
    await this.notices.updateMany({ recipientId: recipient, readAt: null }, { $set: { readAt: at } });
  }

  async page(criteria: AgentNotificationPageCriteria): Promise<readonly AgentNotificationRow[]> {
    const recipient = binaryOf(criteria.recipientId);
    const after = criteria.after === undefined ? undefined : binaryOf(criteria.after);
    if (recipient === undefined || (criteria.after !== undefined && after === undefined)) return [];
    const filter = after === undefined ? { recipientId: recipient, ...ON_A_TICKET } : { recipientId: recipient, ...ON_A_TICKET, _id: { $lt: after } };
    const docs = await this.notices.driver.find(filter, { sort: { _id: -1 }, limit: criteria.limit });
    return docs.map(rowOf);
  }

  async unreadTicketIds(recipientId: string, limit: number): Promise<readonly string[]> {
    const recipient = binaryOf(recipientId);
    if (recipient === undefined) return [];
    // Newest first (ids are UUIDv7): a ticket ranks by its newest unread notice. A bounded read: a few notices per ticket, at most.
    const docs = await this.notices.driver.find({ recipientId: recipient, readAt: null, ...ON_A_TICKET }, { projection: { ticketId: 1 }, sort: { _id: -1 }, limit: limit * UNREAD_SCAN_FACTOR });
    return [...new Set(docs.flatMap((doc) => (doc.ticketId === null ? [] : [fromBinary(doc.ticketId)])))].slice(0, limit);
  }

  async countUnread(recipientId: string, ticketIds: readonly string[], cap: number): Promise<number> {
    const recipient = binaryOf(recipientId);
    const tickets = ticketIds.flatMap((id) => binaryOf(id) ?? []);
    if (recipient === undefined || tickets.length === 0) return 0;
    return (await this.notices.driver.find({ recipientId: recipient, readAt: null, ticketId: { $in: tickets } }, { projection: { _id: 1 }, limit: cap })).length;
  }

  async accountPage(criteria: AgentNotificationPageCriteria): Promise<readonly AccountNoticeRow[]> {
    const recipient = binaryOf(criteria.recipientId);
    const after = criteria.after === undefined ? undefined : binaryOf(criteria.after);
    if (recipient === undefined || (criteria.after !== undefined && after === undefined)) return [];
    const filter = after === undefined ? { recipientId: recipient, ...WITHOUT_A_TICKET } : { recipientId: recipient, ...WITHOUT_A_TICKET, _id: { $lt: after } };
    const docs = await this.notices.driver.find(filter, { sort: { _id: -1 }, limit: criteria.limit });
    return docs.map(accountRowOf);
  }

  async countUnreadAccount(recipientId: string, cap: number): Promise<number> {
    const recipient = binaryOf(recipientId);
    if (recipient === undefined) return 0;
    return (await this.notices.driver.find({ recipientId: recipient, readAt: null, ...WITHOUT_A_TICKET }, { projection: { _id: 1 }, limit: cap })).length;
  }
}
