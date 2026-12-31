import type { AccountNotice, AccountNoticeIncident, AgentNotification, NotificationSlaClock } from '@tasuke/sdk';
import { fewWords } from './bulletin-alerts';
import { bulletinPath, timeToday } from './bulletins';
import { bounceReasonKey } from './delivery';
import { formatDate, formatDateTime } from './format';
import { ticketPath } from './ticket-links';
import { requestPath } from './privacy-requests';
import { satisfactionRatingLabel } from './satisfaction-rating';

/** The translate function of vue-i18n, as much of it as the bell uses. */
type Translate = (key: string, params?: Record<string, unknown>, choice?: number) => string;

/** A notice as the bell shows it. The words of each kind come from i18n (`shell.notifications.kind.<KIND>`); the API sends no text but a rule's notice's. */
export interface BellItem {
  readonly id: string;
  readonly kind: string;
  /** ADR-0102 §3.6: `account` for a notice that names no ticket (its number and product are empty); absent for a ticket's notice. */
  readonly source?: 'account';
  readonly ticketNumber: string;
  /** The name of the ticket's product among the agent's products; empty when the panel does not know it. */
  readonly productName: string;
  readonly createdAt: string;
  readonly read: boolean;
  /** ADR-0058 §5: the target an SLA notice is about; absent for every other kind. */
  readonly slaClock?: NotificationSlaClock;
  /** ADR-0061 §7: why the reply of a `REPLY_BOUNCED` notice bounced; absent for every other kind. */
  readonly bounceCode?: string;
  /** ADR-0085 §3: the rule of an `AUTOMATION_NOTICE` and the text its admin wrote, the one notice that carries one; absent for every other kind. */
  readonly automation?: { readonly ruleName: string; readonly text: string };
  /** ADR-0086 §7: the rating of a `SATISFACTION_LOW_RATING` notice; absent for every other kind. */
  readonly satisfactionRating?: number;
  /** ADR-0086 §5: the scale of that rating, so the bell says a thumbs-down as «Mal», not «0»; absent for every other kind and on older notices. */
  readonly satisfactionScale?: string;
  /** ADR-0102 §3.6: an `AGENT_RENAMED` notice says the agent's current name and, when a provider gave it, that provider's label; absent for every other kind. */
  readonly rename?: { readonly name: string; readonly provider?: string };
  /** ADR-0102 §2.10: why an administrator removed the agent's image, for an `AGENT_AVATAR_REMOVED` notice; absent for every other kind. Never who removed it. */
  readonly avatarRemoval?: { readonly reason: string };
  /** ADR-0173 §2: the title of the maintenance of a `MAINTENANCE_DUE` notice, and whether it had to begin (`START`) or to end (`END`); absent for every other kind. */
  readonly maintenance?: { readonly title: string; readonly moment: string };
  /** ADR-0173 §6: the components, the groups and the beginning of an `INCIDENT_DRAFTED` notice, the draft that an alert left; absent for every other kind. */
  readonly incident?: Omit<AccountNoticeIncident, 'bulletinId'>;
  /** ADR-0191 §1: the number and the last day of the request of a `PERSONAL_DATA_REQUEST_DUE` notice; absent for every other kind. Never who asked. */
  readonly personalDataRequest?: { readonly number: string; readonly dueOn: string };
  /** ADR-0191 §4: the number of the request of a `PERSONAL_DATA_ERASURE` notice, and how its erasure is; absent for every other kind. Never whose it is. */
  readonly personalDataErasure?: { readonly number: string; readonly outcome: string };
  /** ADR-0140 §2: why a `SUBSCRIPTION_TICKET` notice came (a ticket OPENED or LINKED) and the name of what the agent follows, `null` when they can no longer read it; absent for every other kind. */
  readonly subscription?: { readonly reason: string; readonly name: string | null };
}

/** How often the bell asks for the unread count while the tab is visible (SP-17). Polling the API, which reads MongoDB, works whatever replica answers. */
export const NOTIFICATION_POLL_MS = 30_000;

/** The number on the badge: nothing when nothing is unread, and `99+` past 99. */
export function badgeText(count: number | null): string {
  if (count === null || count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

export function bellItems(notices: readonly AgentNotification[], products: ReadonlyArray<{ readonly id: string; readonly name: string }>): BellItem[] {
  return notices.map((notice) => ({
    id: notice.id,
    kind: notice.kind,
    ticketNumber: notice.ticketNumber,
    productName: products.find((product) => product.id === notice.productId)?.name ?? '',
    createdAt: notice.createdAt,
    read: notice.readAt !== null,
    ...(notice.slaClock == null ? {} : { slaClock: notice.slaClock }),
    ...(notice.bounceCode == null ? {} : { bounceCode: notice.bounceCode }),
    ...(notice.automation == null ? {} : { automation: { ruleName: notice.automation.ruleName, text: notice.automation.text } }),
    ...(notice.satisfactionRating == null ? {} : { satisfactionRating: notice.satisfactionRating }),
    ...(notice.satisfactionScale == null ? {} : { satisfactionScale: notice.satisfactionScale }),
    ...(notice.subscription == null ? {} : { subscription: { reason: notice.subscription.reason, name: notice.subscription.name } }),
  }));
}

/** The notices about an escalation of the ticket (ADR-0055, ADR-0056 §2, and its level targets, ADR-0058 §6): they open the ticket with its escalations in view. */
const ESCALATION_KINDS: ReadonlySet<string> = new Set([
  'ESCALATION_OPENED',
  'ESCALATION_INFORMATION_REQUESTED',
  'ESCALATION_RESOLVED',
  'ESCALATION_RETURNED',
  'ESCALATION_SLA_AT_RISK',
  'ESCALATION_SLA_BREACHED',
  // ADR-0071 §5, §9: assigned to the agent, taken from them, released back to their team.
  'ESCALATION_ASSIGNED',
  'ESCALATION_UNASSIGNED',
  'ESCALATION_RELEASED',
]);

/** ADR-0110 §3, §5: a request of the ticket to another product was answered or resolved; the notice opens the ORIGIN ticket with its requests in view. */
const INTERNAL_REQUEST_KINDS: ReadonlySet<string> = new Set(['INTERNAL_REQUEST_REPLIED', 'INTERNAL_REQUEST_RESOLVED']);

/** Where a notice takes the agent: its ticket in the inbox; an escalation notice, the ticket with its escalations in view; an internal request notice, with its requests in view. */
export const ticketPathOf = (notice: Pick<AgentNotification, 'ticketId' | 'kind'>): string =>
  ticketPath(notice.ticketId, { escalations: ESCALATION_KINDS.has(notice.kind), internalRequests: INTERNAL_REQUEST_KINDS.has(notice.kind) });

/**
 * Where a notice without a ticket takes the agent: a maintenance or a possible incident, to its bulletin in Shirase; a request about personal data or its erasure, to the request; what
 * changed of the agent, to their profile.
 */
export function accountPathOf({ maintenance, incident, personalDataRequest, personalDataErasure }: Pick<AccountNotice, 'maintenance' | 'incident' | 'personalDataRequest' | 'personalDataErasure'>): string {
  const bulletin = maintenance ?? incident;
  if (bulletin !== undefined) return bulletinPath(bulletin.bulletinId);
  const request = personalDataRequest ?? personalDataErasure;
  return request === undefined ? '/profile' : requestPath(request.requestId);
}

/** Whether the unread count grew from a count the bell already knew: only news is announced, never the first read of a page load. */
export const grewFrom = (before: number | null, after: number | null): boolean => before !== null && after !== null && after > before;

/**
 * ADR-0102 §3.6: the notices without a ticket as the bell shows them. A rename is said with the agent's CURRENT name (the notice never carries one) and the label
 * of the provider it came from (the slug when the panel cannot label it); with no provider, an administrator renamed them.
 */
export function accountBellItems(notices: readonly AccountNotice[], context: { readonly name: string; readonly providers: ReadonlyArray<{ readonly name: string; readonly label: string }> }): BellItem[] {
  return notices.map((notice) => {
    const slug = notice.rename?.provider ?? null;
    const provider = slug === null ? undefined : (context.providers.find((candidate) => candidate.name === slug)?.label ?? slug);
    return {
      id: notice.id,
      kind: notice.kind,
      source: 'account' as const,
      ticketNumber: '',
      productName: '',
      createdAt: notice.createdAt,
      read: notice.readAt !== null,
      ...(notice.rename == null ? {} : { rename: { name: context.name, ...(provider === undefined ? {} : { provider }) } }),
      ...(notice.avatarRemoval == null ? {} : { avatarRemoval: { reason: notice.avatarRemoval.reason } }),
      ...(notice.maintenance === undefined ? {} : { maintenance: { title: notice.maintenance.title, moment: notice.maintenance.moment } }),
      ...(notice.incident === undefined ? {} : { incident: { components: notice.incident.components, groups: notice.incident.groups, since: notice.incident.since } }),
      ...(notice.personalDataRequest === undefined ? {} : { personalDataRequest: { number: notice.personalDataRequest.number, dueOn: notice.personalDataRequest.dueOn } }),
      ...(notice.personalDataErasure === undefined ? {} : { personalDataErasure: { number: notice.personalDataErasure.number, outcome: notice.personalDataErasure.outcome } }),
    };
  });
}

/** The bell's one list: the ticket notices and the agent's own, newest first. */
export const mergeBellItems = (tickets: readonly BellItem[], mine: readonly BellItem[]): BellItem[] => newestFirst([...tickets, ...mine]);

/** Notices of any list in the order the bell shows them: the newest first. */
export const newestFirst = (items: readonly BellItem[]): BellItem[] => [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** The badge counts both lists; unknown only while neither count is known. */
export const totalUnread = (tickets: number | null, mine: number | null): number | null => (tickets === null && mine === null ? null : (tickets ?? 0) + (mine ?? 0));

/** ADR-0102 §6.4: the kinds that always also sound and pop up, whatever is stored (the API refuses to store a choice against them). */
const UNSILENCEABLE: ReadonlySet<string> = new Set(['SLA_BREACHED', 'TICKET_ASSIGNED']);

/**
 * ADR-0102 §6.3: whether a notice of this kind ALSO sounds and pops up in the panel. Every notice stays in the bell whatever this says; on `PANEL` the agent only chooses
 * this. A kind with no stored choice does (the default is on), and the unsilenceable kinds always do.
 */
export function alsoAlertsOnPanel(kind: string, notifications: Readonly<Record<string, Readonly<Record<string, boolean>>>> | undefined): boolean {
  if (UNSILENCEABLE.has(kind)) return true;
  return notifications?.[kind]?.PANEL !== false;
}

/**
 * ADR-0140 §3: whether a notice of this kind ALSO reaches the agent as a Slack direct message. Off by default for every kind and agent, the unsilenceable ones included (ADR-0102 §6.4 is
 * the bell's): only an explicit `true` turns it on.
 */
export const alsoOnSlack = (kind: string, notifications: Readonly<Record<string, Readonly<Record<string, boolean>>>> | undefined): boolean => notifications?.[kind]?.SLACK === true;

/** The unread notices that were not there on the last look; none on the first look (`known` is `null`), which is the page load and not news. */
export const newUnread = (known: ReadonlySet<string> | null, items: readonly BellItem[]): BellItem[] => (known === null ? [] : items.filter((item) => !item.read && !known.has(item.id)));

/** The kinds the bell has words of their own for; any other (the API may add one) is «Novedad en …». */
const KNOWN = new Set([
  'TICKET_ASSIGNED',
  'CUSTOMER_MESSAGE',
  'ESCALATION_OPENED',
  'ESCALATION_INFORMATION_REQUESTED',
  'ESCALATION_RESOLVED',
  'ESCALATION_RETURNED',
  'ESCALATION_ASSIGNED',
  'ESCALATION_UNASSIGNED',
  'ESCALATION_RELEASED',
  'SLA_AT_RISK',
  'SLA_BREACHED',
  'ESCALATION_SLA_AT_RISK',
  'ESCALATION_SLA_BREACHED',
  'REPLY_BOUNCED',
  'SATISFACTION_LOW_RATING',
  'INTERNAL_REQUEST_RESOLVED',
  'INTERNAL_REQUEST_REPLIED',
  'INTERNAL_REQUEST_ORIGIN_ENDED', // ADR-0154 §2: its ticket is the request's, so it opens the ticket as any other
  'AGENT_RENAMED',
  'AGENT_AVATAR_REMOVED',
  'CUSTOMER_FIELDS_CHANGED',
  'SUBSCRIPTION_TICKET',
  'MAINTENANCE_DUE',
  'INCIDENT_DRAFTED',
  'PERSONAL_DATA_REQUEST_DUE',
  'PERSONAL_DATA_ERASURE',
]);
/** The reasons of a `SUBSCRIPTION_TICKET` notice (ADR-0140 §2), each with words of its own when the bell knows the name of what is followed. */
const SUBSCRIPTION_REASONS: ReadonlySet<string> = new Set(['OPENED', 'LINKED']);
/** The reasons an `AGENT_AVATAR_REMOVED` notice may name (ADR-0102 §2.10), each with words of its own; any other (the API may add one) is said without a reason. */
const AVATAR_REMOVAL_REASONS: ReadonlySet<string> = new Set(['INAPPROPRIATE', 'IMPERSONATION', 'OTHER']);
/** The moments of a `MAINTENANCE_DUE` notice (ADR-0173 §2), each with words of its own. */
const MAINTENANCE_MOMENTS: ReadonlySet<string> = new Set(['START', 'END']);
/** What a `PERSONAL_DATA_ERASURE` notice may say (ADR-0191 §4), each with words of its own. */
const ERASURE_OUTCOMES: ReadonlySet<string> = new Set(['BLOCKED', 'STOPPED', 'FINISHED']);
/** The targets each SLA kind may name: the customer clocks of a ticket (ADR-0058 §5) and the level clocks of an escalation (§6). */
const SLA_CLOCKS: Readonly<Record<string, ReadonlySet<string>>> = {
  SLA_AT_RISK: new Set(['FIRST_RESPONSE', 'RESOLUTION']),
  SLA_BREACHED: new Set(['FIRST_RESPONSE', 'RESOLUTION']),
  ESCALATION_SLA_AT_RISK: new Set(['TAKE', 'RESOLVE']),
  ESCALATION_SLA_BREACHED: new Set(['TAKE', 'RESOLVE']),
};
/**
 * The words of a notice in the bell and in its pop-up, from i18n (`shell.notifications.*`). An SLA notice names its target (`slaClock`), a bounce notice its reason
 * (`bounceCode`), a low rating its label, a rename the agent's name now, the removal of the agent's image its reason, a maintenance its title, a possible incident
 * its components and a request about personal data its last day, when the bell knows them; otherwise the words of its kind alone.
 */
export function bellText(item: BellItem, t: Translate, locale: string): string {
  const params = { number: item.ticketNumber };
  // ADR-0102 §3.6: a rename says the agent's name now, and where it came from.
  if (item.kind === 'AGENT_RENAMED' && item.rename !== undefined) {
    return item.rename.provider === undefined ? t('shell.notifications.renamedByAdmin', { name: item.rename.name }) : t('shell.notifications.renamedThrough', { name: item.rename.name, provider: item.rename.provider });
  }
  // ADR-0102 §2.10: an administrator removed the agent's image; the notice says why, never who.
  if (item.kind === 'AGENT_AVATAR_REMOVED' && item.avatarRemoval !== undefined && AVATAR_REMOVAL_REASONS.has(item.avatarRemoval.reason)) return t(`shell.notifications.avatarRemoved.${item.avatarRemoval.reason}`);
  // ADR-0173 §2: a maintenance does not move by itself; the notice says what it waits for.
  if (item.maintenance !== undefined && MAINTENANCE_MOMENTS.has(item.maintenance.moment)) return t(`shell.notifications.maintenance.${item.maintenance.moment}`, { title: item.maintenance.title });
  // ADR-0173 §6: nobody wrote this draft, so the notice says what it names and not a title.
  if (item.incident !== undefined) {
    const { components, groups } = item.incident;
    if (components.names.length === 0) return t('shell.notifications.incident.noComponent');
    const said = { components: fewWords(components, { t, locale }), groups: fewWords(groups, { t, locale }) };
    return t(`shell.notifications.incident.${groups.names.length === 0 ? 'in' : 'inGroups'}`, said);
  }
  // ADR-0191 §1: its last day is a day of the calendar, the same wherever the agent is.
  if (item.personalDataRequest !== undefined) {
    const { number, dueOn } = item.personalDataRequest;
    return t('shell.notifications.personalDataRequest', { number, date: formatDate(dueOn, locale, 'UTC') });
  }
  // ADR-0191 §4: an erasure goes on by itself until somebody has to go on.
  if (item.personalDataErasure !== undefined && ERASURE_OUTCOMES.has(item.personalDataErasure.outcome)) {
    return t(`shell.notifications.personalDataErasure.${item.personalDataErasure.outcome}`, { number: item.personalDataErasure.number });
  }
  // ADR-0140 §2: a ticket of what the agent follows says the contact's or company's name, while the agent can still read it.
  if (item.kind === 'SUBSCRIPTION_TICKET' && item.subscription?.name != null && SUBSCRIPTION_REASONS.has(item.subscription.reason)) {
    return t(`shell.notifications.subscription.${item.subscription.reason}`, { name: item.subscription.name });
  }
  if (item.slaClock !== undefined && SLA_CLOCKS[item.kind]?.has(item.slaClock) === true) return t(`shell.notifications.slaKind.${item.kind}.${item.slaClock}`, params);
  // ADR-0061 §7: a bounce notice says why, by its code, when the bell knows the code.
  const reason = item.kind === 'REPLY_BOUNCED' ? bounceReasonKey(item.bounceCode) : undefined;
  if (reason !== undefined) return t('shell.notifications.bouncedWith', { ...params, reason: t(reason) });
  if (item.kind === 'SATISFACTION_LOW_RATING' && item.satisfactionRating !== undefined) {
    return t('shell.notifications.lowRatingWith', { ...params, rating: satisfactionRatingLabel(item.satisfactionScale, item.satisfactionRating, t) });
  }
  return t(`shell.notifications.kind.${KNOWN.has(item.kind) ? item.kind : 'other'}`, params);
}

/** A notice as it pops up: in the words of the bell, but for a possible incident, whose title says where it is and its text what fails and since when. */
export function popupOf(item: BellItem, { t, locale, now }: { readonly t: Translate; readonly locale: string; readonly now: number }): { readonly title?: string; readonly message: string } {
  if (item.incident === undefined) return { message: bellText(item, t, locale) };
  const { components, groups, since } = item.incident;
  const words = 'shell.notifications.incident.popup';
  const what = components.names.length === 0 ? t(`${words}.noComponent`) : fewWords(components, { t, locale });
  const time = timeToday(since, now, locale);
  return {
    title: groups.names.length === 0 ? t(`${words}.title`) : t(`${words}.titleIn`, { groups: fewWords(groups, { t, locale }) }),
    message: time === undefined ? t(`${words}.sinceDate`, { what, date: formatDateTime(since, locale) }) : t(`${words}.sinceTime`, { what, time }),
  };
}
