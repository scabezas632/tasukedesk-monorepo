import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isKnownTimeZone } from '../../shared/kernel/zoned-time.js';
import { InvalidAgentPreferencesError } from './agent-profile.errors.js';
import type { InvalidAgentPreferencesField } from './agent-profile.errors.js';

// ADR-0102 §5 and §6: the agent's own preferences, kept on the agent so they follow the person to any browser.

export const Theme = { SYSTEM: 'system', LIGHT: 'light', DARK: 'dark' } as const;
export type Theme = (typeof Theme)[keyof typeof Theme];

/** The panel's languages. */
export const PanelLocale = { ES: 'es', EN: 'en' } as const;
export type PanelLocale = (typeof PanelLocale)[keyof typeof PanelLocale];

export const InboxDensity = { COMFORTABLE: 'comfortable', COMPACT: 'compact' } as const;
export type InboxDensity = (typeof InboxDensity)[keyof typeof InboxDensity];

/** The layouts of the inbox (ADR-0064 §1), the same values the panel keeps today in `tasuke.inbox.layout` (`apps/admin/app/utils/inbox-layout.ts`). */
export const InboxLayout = { TABLE: 'table', KANBAN: 'kanban' } as const;
export type InboxLayout = (typeof InboxLayout)[keyof typeof InboxLayout];

/** ADR-0139 §1: how the SLA badge writes the due moment: the time left (today's), the date and time, the time left under 24 h and the date beyond, or both. */
export const SlaTimeFormat = { RELATIVE: 'relative', DATE_TIME: 'dateTime', AUTO: 'auto', BOTH: 'both' } as const;
export type SlaTimeFormat = (typeof SlaTimeFormat)[keyof typeof SlaTimeFormat];

/** §6.2: the channels a notice may reach the agent through. */
export const NotificationChannel = { PANEL: 'PANEL', EMAIL: 'EMAIL', SLACK: 'SLACK' } as const;
export type NotificationChannel = (typeof NotificationChannel)[keyof typeof NotificationChannel];
/** §6.2: the channels with a notifier (ADR-0140 §3: Slack, by direct message); a choice for e-mail is refused, never stored, until its notifier exists. */
export const AVAILABLE_NOTIFICATION_CHANNELS: readonly NotificationChannel[] = Object.freeze([NotificationChannel.PANEL, NotificationChannel.SLACK]);
/** What a channel does for a kind nobody chose: the panel also alerts (§6.3), Slack sends nothing until the agent turns the kind on (ADR-0140 §3). */
const CHANNEL_DEFAULT: Readonly<Partial<Record<NotificationChannel, boolean>>> = Object.freeze({ [NotificationChannel.PANEL]: true, [NotificationChannel.SLACK]: false });

/**
 * The kinds of notice an agent receives (`NotificationKind` of the notifications context), MIRRORED here as strings: the identity domain imports nothing of another
 * context. A kind added there must be added here too, or the profile refuses it as unknown (a test of the notifications domain pins both lists together).
 */
export const PROFILE_NOTIFICATION_KINDS = Object.freeze([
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
  'AUTOMATION_NOTICE',
  'SATISFACTION_LOW_RATING',
  'INTERNAL_REQUEST_RESOLVED',
  'INTERNAL_REQUEST_REPLIED',
  'INTERNAL_REQUEST_ORIGIN_ENDED',
  'AGENT_RENAMED',
  'AGENT_AVATAR_REMOVED',
  'CUSTOMER_FIELDS_CHANGED',
  'SUBSCRIPTION_TICKET',
  'MAINTENANCE_DUE',
  'INCIDENT_DRAFTED',
  'PERSONAL_DATA_REQUEST_DUE',
  'PERSONAL_DATA_ERASURE',
] as const);
export type ProfileNotificationKind = (typeof PROFILE_NOTIFICATION_KINDS)[number];

/** §6.4: never silenced in the panel. Escalations may be: they stay in the bell anyway. ADR-0140 §3: in Slack these turn on and off like any other kind. */
export const UNSILENCEABLE_NOTIFICATION_KINDS: readonly ProfileNotificationKind[] = Object.freeze(['SLA_BREACHED', 'TICKET_ASSIGNED']);

/**
 * Per kind and channel, whether the agent wants it. On `PANEL` the notice always stays in the bell (§6.3): `false` only means it does not ALSO sound or pop up. On
 * `SLACK`, `true` means a direct message for that kind (ADR-0140 §3). Sparse: only the choices that differ from the channel's default (`PANEL` on, `SLACK` off) are
 * kept, so a kind added later starts as the channel's default.
 */
export type NotificationPreferences = Readonly<Partial<Record<ProfileNotificationKind, Readonly<Partial<Record<NotificationChannel, boolean>>>>>>;

export interface AgentPreferences {
  readonly theme: Theme;
  /** `null`: not chosen yet; the panel uses the browser's language when supported, else `es` (§5.2). */
  readonly locale: PanelLocale | null;
  /** IANA zone (`America/Santiago`). `null`: not chosen yet; the panel uses the browser's and may store it at the first sign-in. Display only: SLA clocks keep the product calendar (§5.4). */
  readonly timeZone: string | null;
  readonly inboxDensity: InboxDensity;
  readonly inboxLayout: InboxLayout;
  /** The id of an inbox view. `null`: the default inbox. A view that no longer exists or is not visible falls back to the default without an error (§5.2). */
  readonly initialView: string | null;
  /** ADR-0139: display only, the API computes every due moment the same way. */
  readonly slaTimeFormat: SlaTimeFormat;
  readonly notifications: NotificationPreferences;
}

export const PREFERENCE_KEYS = ['theme', 'locale', 'timeZone', 'inboxDensity', 'inboxLayout', 'initialView', 'slaTimeFormat', 'notifications'] as const;
export type PreferenceKey = (typeof PREFERENCE_KEYS)[number];

export const DEFAULT_AGENT_PREFERENCES: AgentPreferences = Object.freeze({
  theme: Theme.SYSTEM,
  locale: null,
  timeZone: null,
  inboxDensity: InboxDensity.COMFORTABLE,
  inboxLayout: InboxLayout.TABLE,
  initialView: null,
  slaTimeFormat: SlaTimeFormat.RELATIVE,
  notifications: Object.freeze({}),
});

/** A partial update as it arrives (the wire schema narrows it first; the domain validates every value again, so nothing unknown is ever stored). */
export type AgentPreferencesPatch = { readonly [K in PreferenceKey]?: unknown };

/** An inbox view id: a short token (a built-in view name or an id), never free text. */
const VIEW_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_TIME_ZONE = 64;

const isOneOf = <T extends string>(values: Readonly<Record<string, T>>, value: unknown): value is T => typeof value === 'string' && (Object.values(values) as string[]).includes(value);
const isKind = (value: string): value is ProfileNotificationKind => (PROFILE_NOTIFICATION_KINDS as readonly string[]).includes(value);
const isAvailableChannel = (value: string): value is NotificationChannel => (AVAILABLE_NOTIFICATION_CHANNELS as readonly string[]).includes(value);
/** §6.4 holds for the panel only (ADR-0140 §3). */
const isUnsilenceable = (kind: ProfileNotificationKind, channel: NotificationChannel): boolean => channel === NotificationChannel.PANEL && UNSILENCEABLE_NOTIFICATION_KINDS.includes(kind);
const isTimeZone = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_TIME_ZONE && isKnownTimeZone(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

type Invalid = InvalidAgentPreferencesError;
const invalid = (field: InvalidAgentPreferencesField, reason: InvalidAgentPreferencesError['reason'] = 'UNKNOWN_VALUE'): Result<never, Invalid> =>
  Err(new InvalidAgentPreferencesError(field, reason));

function mergeNotifications(current: NotificationPreferences, patch: unknown): Result<NotificationPreferences, Invalid> {
  if (!isRecord(patch)) return invalid('notifications');
  const next: Partial<Record<ProfileNotificationKind, Partial<Record<NotificationChannel, boolean>>>> = {};
  for (const [kind, channels] of Object.entries(current)) next[kind as ProfileNotificationKind] = { ...channels };
  for (const [kind, channels] of Object.entries(patch)) {
    if (!isKind(kind)) return invalid('notifications', 'UNKNOWN_NOTIFICATION_KIND');
    if (!isRecord(channels)) return invalid('notifications');
    const choices = { ...next[kind] };
    for (const [channel, enabled] of Object.entries(channels)) {
      if (!isAvailableChannel(channel)) return invalid('notifications', 'UNAVAILABLE_NOTIFICATION_CHANNEL');
      if (typeof enabled !== 'boolean') return invalid('notifications');
      if (!enabled && isUnsilenceable(kind, channel)) return invalid('notifications', 'UNSILENCEABLE_NOTIFICATION');
      if (enabled === CHANNEL_DEFAULT[channel]) delete choices[channel];
      else choices[channel] = enabled;
    }
    if (Object.keys(choices).length === 0) delete next[kind];
    else next[kind] = choices;
  }
  return Ok(next);
}

function mergeValue(current: AgentPreferences, key: PreferenceKey, value: unknown): Result<AgentPreferences, Invalid> {
  switch (key) {
    case 'theme':
      return isOneOf(Theme, value) ? Ok({ ...current, theme: value }) : invalid(key);
    case 'locale':
      return value === null || isOneOf(PanelLocale, value) ? Ok({ ...current, locale: value }) : invalid(key);
    case 'timeZone':
      return value === null || isTimeZone(value) ? Ok({ ...current, timeZone: value }) : invalid(key);
    case 'inboxDensity':
      return isOneOf(InboxDensity, value) ? Ok({ ...current, inboxDensity: value }) : invalid(key);
    case 'inboxLayout':
      return isOneOf(InboxLayout, value) ? Ok({ ...current, inboxLayout: value }) : invalid(key);
    case 'initialView':
      return value === null || (typeof value === 'string' && VIEW_ID.test(value)) ? Ok({ ...current, initialView: value }) : invalid(key);
    case 'slaTimeFormat':
      return isOneOf(SlaTimeFormat, value) ? Ok({ ...current, slaTimeFormat: value }) : invalid(key);
    case 'notifications': {
      const notifications = mergeNotifications(current.notifications, value);
      return notifications.isErr() ? notifications : Ok({ ...current, notifications: notifications.unwrap() });
    }
  }
}

const isPreferenceKey = (key: string): key is PreferenceKey => (PREFERENCE_KEYS as readonly string[]).includes(key);
const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * §5.5: merges a partial update into `current`, every key validated on its own; any refusal changes nothing. Answers the new preferences and the keys whose value
 * actually changed, in the order of `PREFERENCE_KEYS` (an update that changes nothing answers no keys).
 */
export function mergePreferences(current: AgentPreferences, patch: AgentPreferencesPatch): Result<{ readonly preferences: AgentPreferences; readonly changed: PreferenceKey[] }, Invalid> {
  let next = current;
  for (const [key, value] of Object.entries(patch)) {
    if (!isPreferenceKey(key)) return invalid('preferences', 'UNKNOWN_PREFERENCE');
    if (value === undefined) continue;
    const merged = mergeValue(next, key, value);
    if (merged.isErr()) return merged;
    next = merged.unwrap();
  }
  const changed = PREFERENCE_KEYS.filter((key) => !sameValue(current[key], next[key]));
  return Ok({ preferences: changed.length === 0 ? current : next, changed });
}

/** The keys whose value differs between two sets of preferences, in the order of `PREFERENCE_KEYS`. */
export function changedPreferenceKeys(before: AgentPreferences, after: AgentPreferences): PreferenceKey[] {
  return PREFERENCE_KEYS.filter((key) => !sameValue(before[key], after[key]));
}

/**
 * Reads stored preferences leniently: a document written before the profile existed, or a value this version no longer knows (a kind or a zone removed), reads as
 * its default, never as an error (staging and every installation hold agents without preferences, ADR-0102 needs no migration).
 */
export function restorePreferences(stored: unknown): AgentPreferences {
  if (!isRecord(stored)) return DEFAULT_AGENT_PREFERENCES;
  let restored = DEFAULT_AGENT_PREFERENCES;
  for (const key of PREFERENCE_KEYS) {
    if (key === 'notifications') continue;
    const merged = mergeValue(restored, key, stored[key]);
    if (merged.isOk()) restored = merged.unwrap();
  }
  const notifications: Partial<Record<ProfileNotificationKind, Partial<Record<NotificationChannel, boolean>>>> = {};
  if (isRecord(stored['notifications'])) {
    for (const [kind, channels] of Object.entries(stored['notifications'])) {
      if (!isKind(kind) || !isRecord(channels)) continue;
      const kept = Object.fromEntries(
        Object.entries(channels).filter(([channel, enabled]) => isAvailableChannel(channel) && typeof enabled === 'boolean' && enabled !== CHANNEL_DEFAULT[channel] && !(enabled === false && isUnsilenceable(kind, channel))),
      );
      if (Object.keys(kept).length > 0) notifications[kind] = kept;
    }
  }
  return { ...restored, notifications };
}
